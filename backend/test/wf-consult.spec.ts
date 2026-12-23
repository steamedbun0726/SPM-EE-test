import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';

import { SharedModule } from '../src/shared/shared.module';
import { M1SeatsModule } from '../src/modules/m1-seats/m1-seats.module';
import { M2RoomsModule } from '../src/modules/m2-rooms/m2-rooms.module';
import { M3MaintenanceModule } from '../src/modules/m3-maintenance/m3-maintenance.module';
import { WfConsultModule } from '../src/modules/wf-consult/wf-consult.module';
import { ConsultService } from '../src/modules/wf-consult/consult.service';
import { detectIntent, parseSeatSlot, formatDate } from '../src/modules/wf-consult/consult-intent';
import { InitSchema1780000000000 } from '../src/database/migrations/1780000000000-init-schema';
import { Wf1Consult1790000000000 } from '../src/database/migrations/1790000000000-wf1-consult';

import { User } from '../src/database/entities/user.entity';
import { Role } from '../src/database/entities/role.entity';
import { Permission } from '../src/database/entities/permission.entity';
import { Space } from '../src/database/entities/space.entity';
import { Seat } from '../src/database/entities/seat.entity';
import { SeatStatusLog } from '../src/database/entities/seat-status-log.entity';
import { Reservation } from '../src/database/entities/reservation.entity';
import { Violation } from '../src/database/entities/violation.entity';
import { RoomBookingRequest } from '../src/database/entities/room-booking-request.entity';
import { ApprovalRecord } from '../src/database/entities/approval-record.entity';
import { WorkOrder } from '../src/database/entities/work-order.entity';
import { Notification } from '../src/database/entities/notification.entity';
import { AuditLog } from '../src/database/entities/audit-log.entity';
import { SystemConfig } from '../src/database/entities/system-config.entity';
import { ConsultTicket } from '../src/database/entities/consult-ticket.entity';
import { ConsultMessage } from '../src/database/entities/consult-message.entity';
import { JwtUser } from '../src/common/decorators/current-user.decorator';

/**
 * WF-1 咨询模块测试：
 * 覆盖意图识别、时段解析、真实取数、写操作二次确认、转人工、人工回复与结单。
 */
describe('WF-1 咨询', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let service: ConsultService;
  let spaceRepo: Repository<Space>;
  let seatRepo: Repository<Seat>;
  let resvRepo: Repository<Reservation>;
  let ticketRepo: Repository<ConsultTicket>;
  let msgRepo: Repository<ConsultMessage>;
  let notifRepo: Repository<Notification>;
  let roomReqRepo: Repository<RoomBookingRequest>;

  const student: JwtUser = {
    userId: 101,
    username: 'student1',
    name: '学生甲',
    roles: ['student'],
    permissions: ['seat.search', 'seat.book'],
    department: 'CS',
  };
  const operator: JwtUser = {
    userId: 900,
    username: 'ops1',
    name: '运营管理员',
    roles: ['ops'],
    permissions: ['consult.reply', 'stats.view'],
    department: '',
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqljs',
          autoSave: false,
          migrationsRun: true,
          entities: [
            User, Role, Permission,
            Space, Seat, SeatStatusLog,
            Reservation, Violation, RoomBookingRequest, ApprovalRecord, WorkOrder,
            Notification, AuditLog, SystemConfig,
            ConsultTicket, ConsultMessage,
          ],
          migrations: [InitSchema1780000000000, Wf1Consult1790000000000],
        }),
        SharedModule,
        M1SeatsModule,
        M2RoomsModule,
        M3MaintenanceModule,
        WfConsultModule,
      ],
    }).compile();

    dataSource = moduleRef.get(DataSource);
    service = moduleRef.get(ConsultService);
    spaceRepo = moduleRef.get(getRepositoryToken(Space));
    seatRepo = moduleRef.get(getRepositoryToken(Seat));
    resvRepo = moduleRef.get(getRepositoryToken(Reservation));
    ticketRepo = moduleRef.get(getRepositoryToken(ConsultTicket));
    msgRepo = moduleRef.get(getRepositoryToken(ConsultMessage));
    notifRepo = moduleRef.get(getRepositoryToken(Notification));
    roomReqRepo = moduleRef.get(getRepositoryToken(RoomBookingRequest));
  });

  beforeEach(async () => {
    await dataSource.synchronize(true);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  async function createSpaceWithSeats(n = 2): Promise<{ space: Space; seats: Seat[] }> {
    const space = await spaceRepo.save(
      spaceRepo.create({
        code: `WF1-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        name: '咨询测试自习室',
        type: 'study',
        openTime: '08:00',
        closeTime: '22:00',
      }),
    );
    const seats: Seat[] = [];
    for (let i = 1; i <= n; i++) {
      seats.push(
        await seatRepo.save(
          seatRepo.create({ spaceId: space.id, seatNo: `A${i}`, status: 'available', statusSource: 'SYSTEM' }),
        ),
      );
    }
    return { space, seats };
  }

  function tomorrow(): string {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return formatDate(d);
  }

  // ===== 纯函数：意图与时段 =====

  describe('意图识别', () => {
    it('识别查空座', () => {
      expect(detectIntent('今天哪里有空的座位')).toBe('query_seats');
      expect(detectIntent('明天下午有空座吗')).toBe('query_seats');
    });

    it('识别我的预约 / 报修 / 教室申请', () => {
      expect(detectIntent('我的预约有哪些')).toBe('query_my_reservations');
      expect(detectIntent('我的报修工单到哪一步了')).toBe('query_work_orders');
      expect(detectIntent('教室申请审批到哪了')).toBe('query_room_requests');
    });

    it('写操作与人工意图优先于查询', () => {
      expect(detectIntent('帮我预约一个座位')).toBe('book_seat');
      expect(detectIntent('取消我的预约')).toBe('cancel_reservation');
      expect(detectIntent('我要人工客服')).toBe('handoff');
    });

    it('无法识别返回 unknown', () => {
      expect(detectIntent('今天天气不错')).toBe('unknown');
      expect(detectIntent('')).toBe('unknown');
    });
  });

  describe('时段解析', () => {
    const now = new Date(2026, 10, 20, 9, 30); // 2026-11-20 09:30

    it('解析明天与上午时段', () => {
      const slot = parseSeatSlot('明天9点到11点有空座吗', now);
      expect(slot).toEqual({ date: '2026-11-21', startHour: 9, endHour: 11 });
    });

    it('解析下午时段并做 12 小时换算', () => {
      const slot = parseSeatSlot('明天下午3点到5点', now);
      expect(slot).toEqual({ date: '2026-11-21', startHour: 15, endHour: 17 });
    });

    it('只给一个时刻时默认 2 小时', () => {
      const slot = parseSeatSlot('今天14点', now);
      expect(slot.date).toBe('2026-11-20');
      expect(slot.endHour - slot.startHour).toBe(2);
    });

    it('未提及时段时按当前整点起算且不超过 4 小时', () => {
      const slot = parseSeatSlot('有空座吗', now);
      expect(slot.date).toBe('2026-11-20');
      expect(slot.startHour).toBe(9);
      expect(slot.endHour).toBe(11);
      expect(slot.endHour - slot.startHour).toBeLessThanOrEqual(4);
    });

    it('超长时段被截断到 4 小时', () => {
      const slot = parseSeatSlot('8点到20点', now);
      expect(slot.endHour - slot.startHour).toBe(4);
    });
  });

  // ===== 真实取数 =====

  describe('查空座调用真实预约规则', () => {
    it('返回数据库中的可预约座位', async () => {
      await createSpaceWithSeats(2);
      const result = await service.ask(student, { content: `${tomorrow()} 14点到16点有空座吗` });

      expect(result.intent).toBe('query_seats');
      const data = result.data as { total: number; seats: Array<{ seatNo: string }> };
      expect(data.total).toBe(2);
      expect(result.answer).toContain('A1');
      expect(data.seats.map((s) => s.seatNo)).toEqual(expect.arrayContaining(['A1', 'A2']));
    });

    it('已被预约的座位不再出现在结果中', async () => {
      const { space, seats } = await createSpaceWithSeats(1);
      await resvRepo.save(
        resvRepo.create({
          userId: student.userId,
          seatId: seats[0].id,
          spaceId: space.id,
          spaceCode: space.code,
          spaceName: space.name,
          seatNo: seats[0].seatNo,
          date: tomorrow(),
          startHour: 14,
          endHour: 16,
          status: 'booked',
        }),
      );

      const result = await service.ask(student, { content: `${tomorrow()} 14点到16点有空座吗` });
      const data = result.data as { total: number };
      expect(data.total).toBe(0);
      expect(result.answer).toContain('暂无');
    });
  });

  // ===== 写操作二次确认 =====

  describe('写操作必须二次确认', () => {
    it('咨询中提到预约时不落库，只给确认提示', async () => {
      await createSpaceWithSeats(1);
      const result = await service.ask(student, { content: '帮我预约一个座位' });

      expect(result.intent).toBe('book_seat');
      expect(result.requiresConfirmation).toBe(true);
      expect(await resvRepo.count()).toBe(0);
    });

    it('未确认时返回摘要且不创建预约', async () => {
      const { seats } = await createSpaceWithSeats(1);
      const preview = await service.bookSeatAction(student, {
        seatId: seats[0].id,
        date: tomorrow(),
        startHour: 14,
        endHour: 16,
      });

      expect(preview.requiresConfirmation).toBe(true);
      expect(preview.summary).toContain('A1');
      expect(await resvRepo.count()).toBe(0);
    });

    it('确认后才真正创建预约', async () => {
      const { seats } = await createSpaceWithSeats(1);
      const done = await service.bookSeatAction(student, {
        seatId: seats[0].id,
        date: tomorrow(),
        startHour: 14,
        endHour: 16,
        confirmed: true,
      });

      expect(done.requiresConfirmation).toBe(false);
      const rows = await resvRepo.find();
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('booked');
      expect(rows[0].seatId).toBe(seats[0].id);
    });

    it('确认后仍走 M1 冲突规则：重复预约被拒', async () => {
      const { seats } = await createSpaceWithSeats(1);
      const input = { seatId: seats[0].id, date: tomorrow(), startHour: 14, endHour: 16, confirmed: true };
      await service.bookSeatAction(student, input);

      await expect(service.bookSeatAction(student, input)).rejects.toBeInstanceOf(ConflictException);
      expect(await resvRepo.count()).toBe(1);
    });

    it('取消预约同样需要确认', async () => {
      const { space, seats } = await createSpaceWithSeats(1);
      const resv = await resvRepo.save(
        resvRepo.create({
          userId: student.userId,
          seatId: seats[0].id,
          spaceId: space.id,
          spaceCode: space.code,
          spaceName: space.name,
          seatNo: seats[0].seatNo,
          date: tomorrow(),
          startHour: 14,
          endHour: 16,
          status: 'booked',
        }),
      );

      const preview = await service.cancelReservationAction(student, { reservationId: resv.id });
      expect(preview.requiresConfirmation).toBe(true);
      expect((await resvRepo.findOneBy({ id: resv.id }))!.status).toBe('booked');

      await service.cancelReservationAction(student, { reservationId: resv.id, confirmed: true });
      expect((await resvRepo.findOneBy({ id: resv.id }))!.status).toBe('cancelled');
    });
  });

  // ===== 转人工与人工处理 =====

  describe('转人工与人工回复', () => {
    it('明确要求人工时转人工并站内通知', async () => {
      const result = await service.ask(student, { content: '我要人工客服' });

      expect(result.intent).toBe('handoff');
      expect(result.ticketStatus).toBe('escalated');
      const ticket = await ticketRepo.findOneBy({ id: result.ticketId });
      expect(ticket!.status).toBe('escalated');
      expect(ticket!.escalateReason).toContain('人工');
      expect(await notifRepo.count()).toBe(1);
    });

    it('连续两轮无法识别后自动转人工', async () => {
      const first = await service.ask(student, { content: '今天天气不错' });
      expect(first.ticketStatus).toBe('open');

      const second = await service.ask(student, { content: '随便聊聊', ticketId: first.ticketId });
      expect(second.ticketStatus).toBe('escalated');
      expect(second.answer).toContain('人工');
    });

    it('非运营角色不能回复工单', async () => {
      const asked = await service.ask(student, { content: '我要人工客服' });
      await expect(service.reply(asked.ticketId, student, '自己回自己')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('回复与队列按 consult.reply 权限判定，不看角色', async () => {
      const asked = await service.ask(student, { content: '我要人工客服' });
      const roleOnly: JwtUser = { ...operator, userId: 901, roles: ['ops'], permissions: [] };

      await expect(service.reply(asked.ticketId, roleOnly, '无权限回复')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.listQueue(roleOnly)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('运营回复后状态变为 replied 并通知提问人', async () => {
      const asked = await service.ask(student, { content: '我要人工客服' });
      const before = await notifRepo.count();

      const ticket = await service.reply(asked.ticketId, operator, '已安排人员处理，请稍候');
      expect(ticket.status).toBe('replied');
      expect(ticket.repliedBy).toBe(operator.userId);
      expect(await notifRepo.count()).toBe(before + 1);

      const messages = await msgRepo.find({ where: { ticketId: asked.ticketId }, order: { id: 'ASC' } });
      expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'agent']);
    });

    it('结单带评价，且无权重的人不能关闭他人咨询', async () => {
      const asked = await service.ask(student, { content: '我要人工客服' });
      await expect(service.close(asked.ticketId, operator, {})).resolves.toBeTruthy();

      const another = await service.ask(student, { content: '我要人工客服' });
      const stranger: JwtUser = { ...student, userId: 102, username: 'other' };
      await expect(service.close(another.ticketId, stranger, {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('本人结单可提交 1-5 分评价，非法分值被拒', async () => {
      const asked = await service.ask(student, { content: '我要人工客服' });
      const closed = await service.close(asked.ticketId, student, { rating: 5, comment: '回复很快' });
      expect(closed.status).toBe('closed');
      expect(closed.rating).toBe(5);
      expect(closed.closedAt).not.toBeNull();

      const second = await service.ask(student, { content: '我要人工客服' });
      await expect(service.close(second.ticketId, student, { rating: 9 })).rejects.toBeTruthy();
    });
  });

  // ===== 教室可用性（接入 WF-4 只读接口） =====

  describe('教室可用性查询', () => {
    async function createClassroom(): Promise<Space> {
      return spaceRepo.save(
        spaceRepo.create({
          code: 'CLASS-301',
          name: '普通教室 301',
          type: 'classroom',
          openTime: '07:00',
          closeTime: '22:00',
        }),
      );
    }

    it('该时段无整教室占用时回答可用', async () => {
      await createClassroom();
      const r = await service.ask(student, {
        content: `${tomorrow()} 301教室下午3点到5点能用吗`,
      });

      expect(r.intent).toBe('check_room_availability');
      expect((r.data as { occupied: boolean }).occupied).toBe(false);
      expect(r.answer).toContain('没有整教室占用');
    });

    it('已被审批通过时说明占用单号', async () => {
      const room = await createClassroom();
      await roomReqRepo.save(
        roomReqRepo.create({
          requestCode: 'RB-TEST-1',
          requesterId: student.userId,
          spaceId: room.id,
          spaceCode: room.code,
          spaceName: room.name,
          date: tomorrow(),
          startHour: 15,
          endHour: 17,
          status: 'approved',
        }),
      );

      const r = await service.ask(student, {
        content: `${tomorrow()} 301教室下午3点到5点能用吗`,
      });

      expect((r.data as { occupied: boolean }).occupied).toBe(true);
      expect(r.answer).toContain('RB-TEST-1');
    });

    it('定位不到教室时列出可选教室', async () => {
      await createClassroom();
      const r = await service.ask(student, { content: '机房下午3点能用吗' });

      expect(r.intent).toBe('check_room_availability');
      expect(r.answer).toContain('没定位到');
    });
  });

  // ===== 可追溯 =====

  it('每次问答都留有消息记录，工单保留首问', async () => {
    const asked = await service.ask(student, { content: '今天有空座吗' });
    const again = await service.ask(student, { content: '我的预约', ticketId: asked.ticketId });

    expect(again.ticketId).toBe(asked.ticketId);
    const messages = await msgRepo.find({ where: { ticketId: asked.ticketId } });
    expect(messages).toHaveLength(4);

    const ticket = await ticketRepo.findOneBy({ id: asked.ticketId });
    expect(ticket!.question).toBe('今天有空座吗');
    expect(ticket!.intent).toBe('query_my_reservations');
  });
});
