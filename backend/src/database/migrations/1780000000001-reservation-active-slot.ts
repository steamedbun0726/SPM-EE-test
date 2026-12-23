import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * B-1 并发下单保护（M1-04）。
 *
 * 原索引 (seatId, date, startHour) 不区分状态，已取消/违约的行也占着槽位，
 * 导致该时段被永久占用、别人再也约不了。
 * 改为只对活跃预约（booked / checked_in）生效的部分唯一索引：
 *   - 并发下同一座位同一时段只允许一笔写入（第二笔触发唯一冲突）；
 *   - 取消/违约后槽位释放，可再次预约。
 *
 * SQLite 与 PostgreSQL 均支持条件索引与 IF NOT EXISTS。
 */
export class ReservationActiveSlot1780000000001 implements MigrationInterface {
  name = 'ReservationActiveSlot1780000000001';

  public async up(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS "IDX_reservations_seat_slot"`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reservations_active_slot" ON "reservations" ("seatId","date","startHour") WHERE "status" IN ('booked','checked_in')`,
    );
  }

  public async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP INDEX IF EXISTS "UQ_reservations_active_slot"`);
    // 回退为不带条件的唯一索引（要求当前不存在同槽位的多条已取消记录）
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_reservations_seat_slot" ON "reservations" ("seatId","date","startHour")`,
    );
  }
}
