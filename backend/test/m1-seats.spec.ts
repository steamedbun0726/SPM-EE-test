import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Reservation } from '../src/database/entities/reservation.entity';
import { Violation } from '../src/database/entities/violation.entity';
import { Seat } from '../src/database/entities/seat.entity';
import { Space } from '../src/database/entities/space.entity';
import { RoomBookingRequest } from '../src/database/entities/room-booking-request.entity';
import { SystemConfig } from '../src/database/entities/system-config.entity';
import { SeatStatusLog } from '../src/database/entities/seat-status-log.entity';
import { InitSchema1780000000000 } from '../src/database/migrations/1780000000000-init-schema';
import { ReservationActiveSlot1780000000001 } from '../src/database/migrations/1780000000001-reservation-active-slot';
import { ReservationsService } from '../src/modules/m1-seats/reservations.service';
import QRCode = require('qrcode');
import { SpacesService } from '../src/shared/spaces/spaces.service';
import { SeatStateService } from '../src/shared/spaces/seat-state.service';
import { SystemConfigService } from '../src/shared/system-config/system-config.service';

const USER1 = 101;
const USER2 = 102;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function tomorrowStr(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function afterTomorrowStr(): string {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

describe('M1 自习座位预约（ReservationsService，sqljs 内存库）', () => {
  let service: ReservationsService;
  let resvRepo: Repository<Reservation>;
  let roomReqRepo: Repository<RoomBookingRequest>;
  let seatRepo: Repository<Seat>;
  let spaceRepo: Repository<Space>;
  let configRepo: Repository<SystemConfig>;
  let violRepo: Repository<Violation>;
  let seatLogRepo: Repository<SeatStatusLog>;

  // 测试基础数据（beforeAll 建一次，beforeEach 只清预约/整教室申请）
  let libSpace: Space;
  let csSpace: Space;
  let allDaySpace: Space;
  let libSeats: Seat[];
  let csSeats: Seat[];
  let allDaySeats: Seat[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqljs',
          autoSave: false,
          migrationsRun: true,
          migrations: [InitSchema1780000000000, ReservationActiveSlot1780000000001],
          entities: [
            Reservation,
            Violation,
            Seat,
            Space,
            RoomBookingRequest,
            SystemConfig,
            SeatStatusLog,
          ],
        }),
        TypeOrmModule.forFeature([
          Reservation,
          Violation,
          Seat,
          Space,
          RoomBookingRequest,
          SystemConfig,
          SeatStatusLog,
        ]),
      ],
      providers: [ReservationsService, SpacesService, SeatStateService, SystemConfigService],
    }).compile();

    service = moduleRef.get(ReservationsService);
    resvRepo = moduleRef.get(getRepositoryToken(Reservation));
    roomReqRepo = moduleRef.get(getRepositoryToken(RoomBookingRequest));
    seatRepo = moduleRef.get(getRepositoryToken(Seat));
    spaceRepo = moduleRef.get(getRepositoryToken(Space));
    configRepo = moduleRef.get(getRepositoryToken(SystemConfig));
    violRepo = moduleRef.get(getRepositoryToken(Violation));
    seatLogRepo = moduleRef.get(getRepositoryToken(SeatStatusLog));

    libSpace = await spaceRepo.save(
      spaceRepo.create({
        code: 'LIB-A-101',
        name: '图书馆自习区 A101',
        type: 'library',
        ownerDept: '',
        openTime: '08:00',
        closeTime: '22:00',
        isActive: true,
      }),
    );
    csSpace = await spaceRepo.save(
      spaceRepo.create({
        code: 'CS-B-201',
        name: '计算机学院自习室 201',
        type: 'study',
        ownerDept: '计算机学院',
        openTime: '09:00',
        closeTime: '21:00',
        isActive: true,
      }),
    );
    allDaySpace = await spaceRepo.save(
      spaceRepo.create({
        code: 'ALL-001',
        name: '全天自习区',
        type: 'study',
        ownerDept: '',
        openTime: '00:00',
        closeTime: '24:00',
        isActive: true,
      }),
    );

    const mkSeats = async (spaceId: number, n: number): Promise<Seat[]> => {
      const rows: Seat[] = [];
      for (let i = 1; i <= n; i++) {
        rows.push(
          await seatRepo.save(
            seatRepo.create({
              spaceId,
              seatNo: `S${String(i).padStart(2, '0')}`,
              hasSocket: i % 2 === 0,
              isActive: true,
              status: 'available',
              statusSource: 'SYSTEM',
            }),
          ),
        );
      }
      return rows;
    };

    libSeats = await mkSeats(libSpace.id, 10);
    csSeats = await mkSeats(csSpace.id, 4);
    allDaySeats = await mkSeats(allDaySpace.id, 2);
  });

  beforeEach(async () => {
    await resvRepo.clear();
    await roomReqRepo.clear();
    await configRepo.clear();
    await violRepo.clear();
  });

  it('冲突检测：同座位重叠时段拒绝，非重叠时段放行，搜索结果随之减少', async () => {
    const date = tomorrowStr();
    const seat = libSeats[0];

    const first = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 9, endHour: 11 });
    expect(first.status).toBe('booked');

    // 时段重叠（右重叠 10-12、左重叠 8-10）均拒绝
    await expect(
      service.bookSeat(USER1, { seatId: seat.id, date, startHour: 10, endHour: 12 }),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.bookSeat(USER1, { seatId: seat.id, date, startHour: 8, endHour: 10 }),
    ).rejects.toThrow(ConflictException);

    // 非重叠时段（11-13 紧邻）可预约
    const ok = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 11, endHour: 13 });
    expect(ok.status).toBe('booked');

    // 搜索 9-11 时该座位被排除（LIB 自习区还剩 9 个；全天空间座位不设开放时间限制，不在断言内）
    const list = await service.searchSeats({ date, startHour: 9, endHour: 11 });
    expect(list.filter((i) => i.spaceId === libSpace.id)).toHaveLength(9);
    expect(list.find((i) => i.seatId === seat.id)).toBeUndefined();
  });

  it('超时预约拒绝：超过 BOOKING_MAX_HOURS（默认 4，可配置）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[1];

    // 5 小时 > 默认 4 小时
    await expect(
      service.bookSeat(USER1, { seatId: seat.id, date, startHour: 9, endHour: 14 }),
    ).rejects.toThrow(BadRequestException);

    // 配置调低为 2 小时：3 小时被拒，2 小时放行
    await configRepo.save(configRepo.create({ key: 'BOOKING_MAX_HOURS', value: '2' }));
    await expect(
      service.bookSeat(USER1, { seatId: seat.id, date, startHour: 9, endHour: 12 }),
    ).rejects.toThrow(BadRequestException);
    const ok = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 9, endHour: 11 });
    expect(ok.status).toBe('booked');
  });

  it('签到：错误动态码拒绝，正确码置 checked_in；同空间同日同码', async () => {
    const date = tomorrowStr();
    const seat = libSeats[2];
    const r = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 10, endHour: 12 });

    await expect(service.checkIn(USER1, r.id, 'WRONG-CODE')).rejects.toThrow(BadRequestException);

    const { code } = service.getDynamicCode(r.spaceId, r.date);
    expect(code).toMatch(/^A\d+\d{4}$/);
    const done = await service.checkIn(USER1, r.id, code);
    expect(done.status).toBe('checked_in');
    expect(done.checkInAt).toBeInstanceOf(Date);
    expect(done.checkInCode).toBe(code);

    // 同空间同日：另一座位动态码一致（空间内共享码）
    const r2 = await service.bookSeat(USER1, { seatId: libSeats[3].id, date, startHour: 10, endHour: 12 });
    expect(service.getDynamicCode(r2.spaceId, r2.date).code).toBe(code);
  });

  it('签到幂等：重复签到返回成功且不重写状态与时间（B-3）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[4];
    const r = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 10, endHour: 12 });

    const { code } = service.getDynamicCode(r.spaceId, r.date);
    const first = await service.checkIn(USER1, r.id, code);
    const firstAt = first.checkInAt!.getTime();
    const logCount = await seatLogRepo.count();

    // 间隔后再签一次：状态、签到时间、签到码都不应变化
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await service.checkIn(USER1, r.id, code);
    expect(second.status).toBe('checked_in');
    expect(second.checkInAt!.getTime()).toBe(firstAt);
    expect(second.checkInCode).toBe(code);

    const rows = await resvRepo.findBy({ id: r.id });
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('checked_in');
    expect(rows[0].checkInAt!.getTime()).toBe(firstAt);
    expect(await seatLogRepo.count()).toBe(logCount);
  });

  it('签到：错误签到码仍返回 400 且不改变预约状态（B-3）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[5];
    const r = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 10, endHour: 12 });

    await expect(service.checkIn(USER1, r.id, 'WRONG-CODE')).rejects.toThrow(BadRequestException);

    const fresh = await resvRepo.findOneBy({ id: r.id });
    expect(fresh!.status).toBe('booked');
    expect(fresh!.checkInAt).toBeNull();
    expect(fresh!.checkInCode).toBe('');

    // 已签到的预约用错误码再签：仍是 400，状态不变
    const { code } = service.getDynamicCode(r.spaceId, r.date);
    await service.checkIn(USER1, r.id, code);
    await expect(service.checkIn(USER1, r.id, 'WRONG-CODE')).rejects.toThrow(BadRequestException);
    const done = await resvRepo.findOneBy({ id: r.id });
    expect(done!.status).toBe('checked_in');
  });

  it('M2 冲突：approved 整教室预约使该空间该时段座位不可约，非重叠时段不受影响', async () => {
    const date = tomorrowStr();
    await roomReqRepo.save(
      roomReqRepo.create({
        requestCode: 'RB-TEST-0001',
        requesterId: 999,
        spaceId: libSpace.id,
        spaceCode: libSpace.code,
        spaceName: libSpace.name,
        date,
        startHour: 9,
        endHour: 12,
        purpose: '考试',
        status: 'approved',
        currentLevel: 1,
        maxLevel: 1,
      }),
    );

    const list = await service.searchSeats({ spaceId: libSpace.id, date, startHour: 9, endHour: 11 });
    expect(list).toHaveLength(0);

    await expect(
      service.bookSeat(USER1, { seatId: libSeats[4].id, date, startHour: 10, endHour: 11 }),
    ).rejects.toThrow(ConflictException);

    // 不重叠时段仍可预约
    const ok = await service.bookSeat(USER1, { seatId: libSeats[4].id, date, startHour: 13, endHour: 14 });
    expect(ok.status).toBe('booked');
  });

  it('院系自习室：仅本系可见/可预约', async () => {
    const date = tomorrowStr();

    const otherDept = await service.searchSeats({ date, startHour: 10, endHour: 12 }, { department: '数学学院' });
    expect(otherDept.filter((i) => i.spaceId === csSpace.id)).toHaveLength(0);

    const ownDept = await service.searchSeats({ date, startHour: 10, endHour: 12 }, { department: '计算机学院' });
    expect(ownDept.filter((i) => i.spaceId === csSpace.id)).toHaveLength(4);

    await expect(
      service.bookSeat(USER1, { seatId: csSeats[0].id, date, startHour: 10, endHour: 12 }, { department: '数学学院' }),
    ).rejects.toThrow(ForbiddenException);

    // 无部门上下文（如未识别院系的调用方）：院系空间不可见、不可预约；公共空间不受影响
    const noDept = await service.searchSeats({ date, startHour: 10, endHour: 12 });
    expect(noDept.filter((i) => i.spaceId === csSpace.id)).toHaveLength(0);
    expect(noDept.filter((i) => i.spaceId === libSpace.id).length).toBeGreaterThan(0);
    await expect(
      service.bookSeat(USER1, { seatId: csSeats[1].id, date, startHour: 10, endHour: 12 }),
    ).rejects.toThrow(ForbiddenException);

    // 本系学生预约成功（放行断言）
    const ok = await service.bookSeat(
      USER1,
      { seatId: csSeats[2].id, date, startHour: 10, endHour: 12 },
      { department: '计算机学院' },
    );
    expect(ok.status).toBe('booked');
    expect(ok.spaceId).toBe(csSpace.id);
  });

  it('签到二维码：SVG 结构合法，内容与当日动态码一致，同一空间同日确定', async () => {
    const date = tomorrowStr();
    const qr = await service.getQrCode(libSpace.id, date);

    // SVG 结构：以 <svg 开头、含 </svg>，且携带二维码矩阵 path
    expect(qr.svg.startsWith('<svg')).toBe(true);
    expect(qr.svg).toContain('</svg>');
    expect(qr.svg).toContain('<path');

    // 内容与动态码一致（二维码内容即签到码）
    expect(qr.code).toBe(service.getDynamicCode(libSpace.id, date).code);
    expect(qr.code).toMatch(/^A\d+\d{4}$/);

    // SVG 即「以动态码为内容、固定参数」的确定性输出（防止编码内容被篡改而不自知）
    const ref = await QRCode.toString(qr.code, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#000000', light: '#ffffff' },
    });
    expect(qr.svg).toBe(ref);

    // 确定性：同一 (spaceId, date) 生成同一 SVG；不同日期生成不同 SVG
    const again = await service.getQrCode(libSpace.id, date);
    expect(again.svg).toBe(qr.svg);
    const nextDay = await service.getQrCode(libSpace.id, afterTomorrowStr());
    expect(nextDay.svg).not.toBe(qr.svg);
  });

  it('取消：未开始的 booked 可取消，已开始的不可取消', async () => {
    const future = await service.bookSeat(USER1, {
      seatId: libSeats[5].id,
      date: tomorrowStr(),
      startHour: 10,
      endHour: 12,
    });
    const cancelled = await service.cancel(USER1, future.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);

    // 今天 0-1 已过去的时段：book 可建（契约未禁止过去时段），但不可取消
    const started = await service.bookSeat(USER1, {
      seatId: allDaySeats[0].id,
      date: todayStr(),
      startHour: 0,
      endHour: 1,
    });
    await expect(service.cancel(USER1, started.id)).rejects.toThrow(ConflictException);
  });

  it('历史复用 rebook：取消后按原座位/时段重新预约（复用原行，schema 槽位唯一）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[6];
    const r = await service.bookSeat(USER1, { seatId: seat.id, date, startHour: 14, endHour: 15 });
    await service.cancel(USER1, r.id);

    // 取消后进入历史
    const histBefore = await service.history(USER1, { page: 1 });
    expect(histBefore.items.some((i) => i.id === r.id)).toBe(true);

    // rebook：复用同一行重新激活为 booked
    const reb = await service.rebook(USER1, r.id);
    expect(reb.id).toBe(r.id);
    expect(reb.status).toBe('booked');
    expect(reb.seatId).toBe(seat.id);
    expect(reb.startHour).toBe(14);
    expect(reb.endHour).toBe(15);
    expect(reb.cancelledAt).toBeNull();

    // 活跃预约再 rebook → 拒绝
    await expect(service.rebook(USER1, reb.id)).rejects.toThrow(ConflictException);
  });

  it('并发预约：同一座位同一时段只成功一笔，另一笔 409，库中仅 1 条 booked（B-1 / M1-04）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[7];

    const results = await Promise.allSettled([
      service.bookSeat(USER1, { seatId: seat.id, date, startHour: 9, endHour: 10 }),
      service.bookSeat(USER2, { seatId: seat.id, date, startHour: 9, endHour: 10 }),
    ]);

    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(
      await resvRepo.countBy({ seatId: seat.id, date, startHour: 9, status: 'booked' }),
    ).toBe(1);
  });

  it('数据库兜底：前置冲突检查同时放行时，唯一索引仍挡住第二笔（B-1）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[8];

    // 模拟两个请求同时通过前置冲突检查：绕过应用层检查，直接施压数据库保护
    const svc = service as unknown as { hasConflict: (...args: unknown[]) => Promise<boolean> };
    const original = svc.hasConflict.bind(service);
    svc.hasConflict = async () => false;
    try {
      const results = await Promise.allSettled([
        service.bookSeat(USER1, { seatId: seat.id, date, startHour: 10, endHour: 11 }),
        service.bookSeat(USER2, { seatId: seat.id, date, startHour: 10, endHour: 11 }),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
      expect(
        await resvRepo.countBy({ seatId: seat.id, date, startHour: 10, status: 'booked' }),
      ).toBe(1);
    } finally {
      svc.hasConflict = original;
    }
  });

  it('取消后释放槽位：他人可再次预约同一座位同一时段（部分唯一索引）', async () => {
    const date = tomorrowStr();
    const seat = libSeats[9];

    const first = await service.bookSeat(USER1, {
      seatId: seat.id,
      date,
      startHour: 15,
      endHour: 16,
    });
    await service.cancel(USER1, first.id);

    const again = await service.bookSeat(USER2, { seatId: seat.id, date, startHour: 15, endHour: 16 });
    expect(again.status).toBe('booked');
    expect(await resvRepo.countBy({ seatId: seat.id, date, startHour: 15, status: 'booked' })).toBe(1);
  });

  it('违约限制：当月违约未达上限时放行（B-2）', async () => {
    const date = tomorrowStr();
    for (let i = 0; i < 2; i++) {
      await violRepo.save(
        violRepo.create({ userId: USER1, reservationId: null, type: 'no_show', reason: '测试违约' }),
      );
    }
    const r = await service.bookSeat(USER1, { seatId: libSeats[0].id, date, startHour: 9, endHour: 10 });
    expect(r.status).toBe('booked');
  });

  it('违约限制：达到上限拒绝并给出剩余天数，参数可配（B-2）', async () => {
    const date = tomorrowStr();
    for (let i = 0; i < 3; i++) {
      await violRepo.save(
        violRepo.create({ userId: USER1, reservationId: null, type: 'no_show', reason: '测试违约' }),
      );
    }

    let err: Error | undefined;
    try {
      await service.bookSeat(USER1, { seatId: libSeats[0].id, date, startHour: 9, endHour: 10 });
    } catch (e) {
      err = e as Error;
    }
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err?.message).toContain('本月违约 3 次已达上限');
    expect(err?.message).toMatch(/7 天后可再次预约/);

    // 其他用户不受影响
    const ok = await service.bookSeat(USER2, { seatId: libSeats[1].id, date, startHour: 9, endHour: 10 });
    expect(ok.status).toBe('booked');

    // 参数可调：上限 2、禁约 5 天（不是硬编码）
    await configRepo.save(configRepo.create({ key: 'maxViolationsPerMonth', value: '2' }));
    await configRepo.save(configRepo.create({ key: 'violationBanDays', value: '5' }));
    let err2: Error | undefined;
    try {
      await service.bookSeat(USER1, { seatId: libSeats[0].id, date, startHour: 11, endHour: 12 });
    } catch (e) {
      err2 = e as Error;
    }
    expect(err2).toBeInstanceOf(ForbiddenException);
    expect(err2?.message).toMatch(/5 天后可再次预约/);
  });

  it('违约限制：跨月后重新计数，可再次预约（B-2）', async () => {
    const date = tomorrowStr();
    const lastMonth = new Date();
    lastMonth.setMonth(lastMonth.getMonth() - 1, 15);

    for (let i = 0; i < 3; i++) {
      const v = await violRepo.save(
        violRepo.create({ userId: USER1, reservationId: null, type: 'no_show', reason: '上个月违约' }),
      );
      await violRepo.update(v.id, { createdAt: lastMonth });
    }

    const r = await service.bookSeat(USER1, { seatId: libSeats[0].id, date, startHour: 9, endHour: 10 });
    expect(r.status).toBe('booked');
  });

  it('stats：按空间统计 bookingCount / noShowCount / checkedInCount', async () => {
    const date = tomorrowStr();
    await service.bookSeat(USER1, { seatId: libSeats[0].id, date, startHour: 9, endHour: 10 }); // booked
    const r = await service.bookSeat(USER2, { seatId: libSeats[1].id, date, startHour: 9, endHour: 10 });
    await service.checkIn(USER2, r.id, service.getDynamicCode(r.spaceId, r.date).code); // checked_in
    const r3 = await service.bookSeat(USER1, { seatId: libSeats[2].id, date, startHour: 9, endHour: 10 });
    await resvRepo.update(r3.id, { status: 'no_show', noShowAt: new Date() }); // no_show

    const rows = await service.stats();
    const row = rows.find((s) => s.spaceId === libSpace.id);
    expect(row).toBeDefined();
    expect(row!.bookingCount).toBe(3);
    expect(row!.checkedInCount).toBe(1);
    expect(row!.noShowCount).toBe(1);
  });

  it('statsOverview：近 7 天利用率 / 预约量 / 时段热力 / 每日趋势，取消不计入', async () => {
    const today = todayStr();
    const tomorrow = tomorrowStr();
    const after = afterTomorrowStr();

    // 有效预约 3 条：今天 9-11、明天 10-12、后天 14-16
    await service.bookSeat(USER1, { seatId: libSeats[0].id, date: today, startHour: 9, endHour: 11 });
    await service.bookSeat(USER1, { seatId: libSeats[1].id, date: tomorrow, startHour: 10, endHour: 12 });
    await service.bookSeat(USER1, { seatId: libSeats[2].id, date: after, startHour: 14, endHour: 16 });

    // 取消预约：不计入有效预约与热力
    const cancelled = await service.bookSeat(USER1, {
      seatId: libSeats[3].id,
      date: tomorrow,
      startHour: 18,
      endHour: 19,
    });
    await service.cancel(USER1, cancelled.id);

    const overview = await service.statsOverview(7);
    expect(overview.days).toBe(7);
    expect(overview.fromDate).toBe(today);
    expect(overview.daily).toHaveLength(7);
    expect(overview.hourly).toHaveLength(24);

    // 汇总：3 条有效 + 1 条取消；有效座位小时 = 2+2+2
    expect(overview.totals.reservations).toBe(3);
    expect(overview.totals.cancelled).toBe(1);
    expect(overview.totals.seats).toBe(16);
    expect(overview.totals.seatHours).toBe(6);

    // 容量 = LIB 10×14×7 + CS 4×12×7 + ALL 2×24×7 = 980+336+336 = 1652
    expect(overview.totals.capacityHours).toBe(1652);
    expect(overview.totals.utilization).toBe(0.4); // 6/1652≈0.363%

    // 时段热力：今天 9-11→9,10；明天 10-12→10,11；后天 14-16→14,15；取消的 18 点不计
    const hourly = (hour: number) => overview.hourly.find((x) => x.hour === hour)!.count;
    expect(hourly(9)).toBe(1);
    expect(hourly(10)).toBe(2);
    expect(hourly(11)).toBe(1);
    expect(hourly(14)).toBe(1);
    expect(hourly(15)).toBe(1);
    expect(hourly(18)).toBe(0);

    // 每日趋势：今天 / 明天 / 后天各 1 条有效预约
    const daily = (date: string) => overview.daily.find((x) => x.date === date)!.count;
    expect(daily(today)).toBe(1);
    expect(daily(tomorrow)).toBe(1);
    expect(daily(after)).toBe(1);

    // 按空间明细：LIB 3 条、6 座位小时、利用率 6/980≈0.6%
    const lib = overview.spaces.find((s) => s.spaceId === libSpace.id)!;
    expect(lib.seats).toBe(10);
    expect(lib.bookingCount).toBe(3);
    expect(lib.seatHours).toBe(6);
    expect(lib.capacityHours).toBe(980);
    expect(lib.utilization).toBe(0.6);

    // days 越界收敛到 90
    const clamped = await service.statsOverview(999);
    expect(clamped.days).toBe(90);
  });
});
