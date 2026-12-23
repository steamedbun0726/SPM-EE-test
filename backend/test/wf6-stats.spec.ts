import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { SharedModule } from '../src/shared/shared.module';
import { M1SeatsModule } from '../src/modules/m1-seats/m1-seats.module';
import { M2RoomsModule } from '../src/modules/m2-rooms/m2-rooms.module';
import { M3MaintenanceModule } from '../src/modules/m3-maintenance/m3-maintenance.module';
import { Wf6StatsModule } from '../src/modules/wf6-stats/wf6-stats.module';
import { Wf6StatsService } from '../src/modules/wf6-stats/wf6-stats.service';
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
import { WorkOrderEvent } from '../src/database/entities/work-order-event.entity';
import { Notification } from '../src/database/entities/notification.entity';
import { AuditLog } from '../src/database/entities/audit-log.entity';
import { SystemConfig } from '../src/database/entities/system-config.entity';
import { ConsultTicket } from '../src/database/entities/consult-ticket.entity';
import { ConsultMessage } from '../src/database/entities/consult-message.entity';

/** WF-6 跨模块看板：只做聚合，验证三类数据都能取到且口径正确 */
describe('WF-6 跨模块运营看板', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let stats: Wf6StatsService;
  let spaceRepo: Repository<Space>;
  let seatRepo: Repository<Seat>;
  let resvRepo: Repository<Reservation>;
  let roomReqRepo: Repository<RoomBookingRequest>;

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
            Reservation, Violation, RoomBookingRequest, ApprovalRecord,
            WorkOrder, WorkOrderEvent,
            Notification, AuditLog, SystemConfig,
            ConsultTicket, ConsultMessage,
          ],
          migrations: [InitSchema1780000000000, Wf1Consult1790000000000],
        }),
        SharedModule,
        M1SeatsModule,
        M2RoomsModule,
        M3MaintenanceModule,
        Wf6StatsModule,
      ],
    }).compile();

    dataSource = moduleRef.get(DataSource);
    stats = moduleRef.get(Wf6StatsService);
    spaceRepo = moduleRef.get(getRepositoryToken(Space));
    seatRepo = moduleRef.get(getRepositoryToken(Seat));
    resvRepo = moduleRef.get(getRepositoryToken(Reservation));
    roomReqRepo = moduleRef.get(getRepositoryToken(RoomBookingRequest));
  });

  beforeEach(async () => {
    await dataSource.synchronize(true);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  async function seedSpace(): Promise<{ space: Space; seat: Seat }> {
    const space = await spaceRepo.save(
      spaceRepo.create({
        code: 'WF6-A101',
        name: '看板测试自习室',
        type: 'study',
        openTime: '08:00',
        closeTime: '22:00',
      }),
    );
    const seat = await seatRepo.save(
      seatRepo.create({ spaceId: space.id, seatNo: 'A1', status: 'available', statusSource: 'SYSTEM' }),
    );
    return { space, seat };
  }

  it('空数据时也能返回三类板块，不抛错', async () => {
    const r = await stats.overview();

    expect(r.windowDays).toBe(7);
    expect(Array.isArray(r.seats.bySpace)).toBe(true);
    expect(r.rooms.pendingCount).toBe(0);
    expect(r.workOrders).toBeTruthy();
    expect(typeof r.generatedAt).toBe('string');
  });

  it('座位预约数据进入 bySpace 与 overview', async () => {
    const { space, seat } = await seedSpace();
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(
      tomorrow.getDate(),
    ).padStart(2, '0')}`;

    await resvRepo.save(
      resvRepo.create({
        userId: 101,
        seatId: seat.id,
        spaceId: space.id,
        spaceCode: space.code,
        spaceName: space.name,
        seatNo: seat.seatNo,
        date,
        startHour: 14,
        endHour: 16,
        status: 'booked',
      }),
    );

    const r = await stats.overview(3);
    expect(r.windowDays).toBe(3);

    const row = (r.seats.bySpace as Array<{ spaceId: number; bookingCount: number }>).find(
      (x) => x.spaceId === space.id,
    );
    expect(row).toBeTruthy();
    expect(row!.bookingCount).toBeGreaterThanOrEqual(1);
  });

  it('待审批教室申请计入 pendingCount，且最多返回 5 条明细', async () => {
    const { space } = await seedSpace();
    for (let i = 0; i < 7; i++) {
      await roomReqRepo.save(
        roomReqRepo.create({
          requestCode: `WF6-RB-${i}`,
          requesterId: 101,
          spaceId: space.id,
          spaceCode: space.code,
          spaceName: space.name,
          date: '2026-12-30',
          startHour: 9 + i,
          endHour: 10 + i,
          status: 'pending',
        }),
      );
    }

    const r = await stats.overview();
    expect(r.rooms.pendingCount).toBe(7);
    expect((r.rooms.pending as unknown[]).length).toBe(5);
  });

  it('非法 days 参数回退为 7，超过 90 被截断', async () => {
    expect((await stats.overview(0)).windowDays).toBe(7);
    expect((await stats.overview(Number.NaN)).windowDays).toBe(7);
    expect((await stats.overview(365)).windowDays).toBe(90);
  });
});
