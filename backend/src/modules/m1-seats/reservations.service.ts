import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import QRCode = require('qrcode');
import { Between, FindOptionsWhere, In, Repository } from 'typeorm';
import { Reservation, ReservationStatus } from '../../database/entities/reservation.entity';
import { Violation } from '../../database/entities/violation.entity';
import { RoomBookingRequest } from '../../database/entities/room-booking-request.entity';
import { Seat } from '../../database/entities/seat.entity';
import { Space, SpaceType } from '../../database/entities/space.entity';
import { SpacesService } from '../../shared/spaces/spaces.service';
import { SystemConfigService } from '../../shared/system-config/system-config.service';

export interface SearchSeatsQuery {
  spaceId?: number;
  spaceName?: string;
  date: string;
  startHour: number;
  endHour: number;
  hasSocket?: boolean;
}

export interface SearchSeatItem {
  seatId: number;
  seatNo: string;
  hasSocket: boolean;
  spaceId: number;
  spaceCode: string;
  spaceName: string;
  spaceType: SpaceType;
  ownerDept: string;
  openTime: string;
  closeTime: string;
}

export interface BookSeatInput {
  seatId: number;
  date: string;
  startHour: number;
  endHour: number;
}

export interface ReservationStatsRow {
  spaceId: number;
  code: string;
  name: string;
  bookingCount: number;
  noShowCount: number;
  checkedInCount: number;
}

/** 运营看板：按空间统计明细 */
export interface StatsOverviewSpaceRow {
  spaceId: number;
  code: string;
  name: string;
  seats: number;
  bookingCount: number;
  noShowCount: number;
  checkedInCount: number;
  /** 近 N 天有效预约占用座位小时数 */
  seatHours: number;
  /** 近 N 天可运营座位小时数 = 启用座位 × 每日开放时长 × 天数 */
  capacityHours: number;
  /** 座位利用率（0-100，保留 1 位小数） */
  utilization: number;
}

/** 运营看板：汇总数据 */
export interface StatsOverview {
  days: number;
  fromDate: string;
  toDate: string;
  totals: {
    spaces: number;
    seats: number;
    reservations: number;
    noShow: number;
    checkedIn: number;
    cancelled: number;
    seatHours: number;
    capacityHours: number;
    utilization: number;
  };
  spaces: StatsOverviewSpaceRow[];
  /** 24 小时时段热度：每条有效预约覆盖的小时各计 1 */
  hourly: Array<{ hour: number; count: number }>;
  /** 按日预约量（窗口内无预约的日期补 0） */
  daily: Array<{ date: string; count: number }>;
}

/** 调用者上下文（用于院系自习室开放范围校验） */
export interface CallerContext {
  department?: string;
}

/** 维修下架影响到的预约（M3 集成返回结构） */
export interface MaintenanceCancelledReservation {
  id: number;
  userId: number;
  seatId: number;
  seatNo: string;
  spaceName: string;
  date: string;
  startHour: number;
  endHour: number;
  /** 时段已开始或已签到，未取消，需人工协调 */
  ongoing: boolean;
  /** 已被系统取消 */
  cancelled: boolean;
}

/** 冲突检测中视为占用预约的状态 */
const ACTIVE_RESERVATION_STATUSES: ReservationStatus[] = ['booked', 'checked_in'];

/** 历史记录分页大小 */
const HISTORY_PAGE_SIZE = 10;

/**
 * M1 自习座位预约核心业务。
 * 冲突检测（searchSeats / bookSeat 共用）：
 *   座位可预约 ⇔ Seat.isActive && status='available'
 *     && 无 Reservation 冲突（同 seatId+date+时段重叠+booked/checked_in）
 *     && 无 M2 冲突（同 spaceId+date+时段重叠+approved 的 RoomBookingRequest）
 *     && 院系自习室（ownerDept 非空）仅本系可见/可约
 */
@Injectable()
export class ReservationsService {
  constructor(
    @InjectRepository(Reservation) private readonly resvRepo: Repository<Reservation>,
    @InjectRepository(Violation) private readonly violRepo: Repository<Violation>,
    @InjectRepository(RoomBookingRequest) private readonly roomReqRepo: Repository<RoomBookingRequest>,
    @InjectRepository(Seat) private readonly seatRepo: Repository<Seat>,
    @InjectRepository(Space) private readonly spaceRepo: Repository<Space>,
    private readonly spacesService: SpacesService,
    private readonly configService: SystemConfigService,
  ) {}

  // ===== 搜索 =====

  /**
   * 搜索可预约座位：Seat.isActive && status=available，且该座位在该日期时段无冲突。
   * user.department 用于院系自习室（ownerDept 非空）可见性过滤。
   */
  async searchSeats(query: SearchSeatsQuery, user?: CallerContext): Promise<SearchSeatItem[]> {
    const { spaceId, spaceName, date, startHour, endHour, hasSocket } = query;
    this.assertValidSlot(date, startHour, endHour);

    const qb = this.seatRepo
      .createQueryBuilder('seat')
      .innerJoinAndSelect('seat.space', 'space')
      .where('seat.isActive = :isActive', { isActive: true })
      .andWhere('seat.status = :status', { status: 'available' });
    if (spaceId !== undefined) qb.andWhere('seat.spaceId = :spaceId', { spaceId });
    if (spaceName) qb.andWhere('space.name LIKE :name', { name: `%${spaceName}%` });
    if (hasSocket !== undefined) qb.andWhere('seat.hasSocket = :hasSocket', { hasSocket });

    const seats = await qb.getMany();
    const result: SearchSeatItem[] = [];
    for (const seat of seats) {
      const space = seat.space;
      // 院系自习室：仅当调用者 department === ownerDept 可见（M1-05）
      if (space.ownerDept && user?.department !== space.ownerDept) continue;
      const conflicted = await this.hasConflict(seat.id, space.id, date, startHour, endHour);
      if (conflicted) continue;
      result.push({
        seatId: seat.id,
        seatNo: seat.seatNo,
        hasSocket: seat.hasSocket,
        spaceId: space.id,
        spaceCode: space.code,
        spaceName: space.name,
        spaceType: space.type,
        ownerDept: space.ownerDept,
        openTime: space.openTime,
        closeTime: space.closeTime,
      });
    }
    return result;
  }

  // ===== 预约 =====

  /**
   * 预约座位。校验：时段整点、时长 <= BOOKING_MAX_HOURS（默认 4）、
   * 座位存在且可约、空间开放时间范围、无冲突。成功后创建 status='booked' 记录。
   * M1 个人预约不改变 Seat.status（占用关系由 Reservation 表达）。
   */
  async bookSeat(userId: number, input: BookSeatInput, user?: CallerContext): Promise<Reservation> {
    const { seatId, date, startHour, endHour } = input;
    this.assertValidSlot(date, startHour, endHour);

    const maxHours = await this.configService.getInt('BOOKING_MAX_HOURS', 4);
    if (endHour - startHour > maxHours) {
      throw new BadRequestException(`单次预约时长不能超过 ${maxHours} 小时`);
    }

    await this.assertNotViolationBanned(userId);

    const seat = await this.spacesService.findSeatById(seatId); // 不存在抛 404
    if (!seat.isActive || seat.status !== 'available') {
      throw new ConflictException('该座位当前不可预约');
    }

    const space = seat.space;
    // 院系自习室：仅本系可预约
    if (space.ownerDept && user?.department !== space.ownerDept) {
      throw new ForbiddenException('该自习室仅对所属院系开放');
    }

    // 空间开放时间（openTime/closeTime 为 HH:mm 字符串）
    const openHour = this.parseHour(space.openTime);
    const closeHour = this.parseHour(space.closeTime);
    if (startHour < openHour || endHour > closeHour) {
      throw new BadRequestException(`空间开放时间为 ${space.openTime}-${space.closeTime}，预约时段不在开放范围内`);
    }

    if (await this.hasConflict(seatId, space.id, date, startHour, endHour)) {
      throw new ConflictException('该座位在该时段已被预约或整教室占用');
    }

    // 唯一索引是 (seatId, date, startHour)，不含状态：同一个起点时段一旦有过
    // 取消/违约/完成的历史行，直接 insert 会撞索引抛 500，用户表现为「取消后再也约不上」。
    // 与 rebook 保持同一策略：复用历史行重新激活，而不是新增。
    const stale = await this.resvRepo.findOneBy({ seatId, date, startHour });
    if (stale) {
      if (stale.status === 'booked' || stale.status === 'checked_in') {
        throw new ConflictException('该座位在该时段已被预约');
      }
      stale.userId = userId;
      stale.endHour = endHour;
      stale.spaceId = space.id;
      stale.spaceCode = space.code;
      stale.spaceName = space.name;
      stale.seatNo = seat.seatNo;
      stale.status = 'booked';
      stale.checkInAt = null;
      stale.checkInCode = '';
      stale.cancelledAt = null;
      stale.noShowAt = null;
      stale.remindBeforeSent = false;
      stale.remindAfterSent = false;
      return this.resvRepo.save(stale);
    }

    const resv = this.resvRepo.create({
      userId,
      seatId,
      spaceId: space.id,
      spaceCode: space.code,
      spaceName: space.name,
      seatNo: seat.seatNo,
      date,
      startHour,
      endHour,
      status: 'booked',
    });
    try {
      return await this.resvRepo.save(resv);
    } catch (e) {
      // 并发下两个请求可能同时通过上面的冲突检查，由数据库部分唯一索引兜底：
      // 只允许一笔写入，另一笔转换为 409 而不是 500。
      if (this.isUniqueViolation(e)) {
        throw new ConflictException('该座位该时段已被预约');
      }
      throw e;
    }
  }

  // ===== 签到 =====

  /** 签到：code 必须与预约座位所在空间的动态码一致；成功置 checked_in + checkInAt */
  async checkIn(userId: number, reservationId: number, code: string): Promise<Reservation> {
    const resv = await this.resvRepo.findOneBy({ id: reservationId, userId });
    if (!resv) throw new NotFoundException('预约不存在');

    const expected = this.getDynamicCode(resv.spaceId, resv.date).code;

    // 幂等：已签到的预约重复签到，校验签到码后直接返回，不重写状态与签到时间
    if (resv.status === 'checked_in') {
      if (code !== expected) throw new BadRequestException('签到码错误');
      return resv;
    }

    if (resv.status !== 'booked') throw new ConflictException('当前状态不可签到');
    if (code !== expected) throw new BadRequestException('签到码错误');

    resv.status = 'checked_in';
    resv.checkInAt = new Date();
    resv.checkInCode = code;
    return this.resvRepo.save(resv);
  }

  // ===== 查询 =====

  async listMyReservations(userId: number, query: { status?: string } = {}): Promise<Reservation[]> {
    const where: FindOptionsWhere<Reservation> = { userId };
    if (query.status) where.status = query.status as ReservationStatus;
    return this.resvRepo.find({ where, order: { date: 'DESC', startHour: 'DESC', id: 'DESC' } });
  }

  /** 历史预定（completed / no_show / cancelled），分页 */
  async history(userId: number, query: { page?: number } = {}): Promise<{ items: Reservation[]; total: number }> {
    const page = Math.max(1, query.page ?? 1);
    const [items, total] = await this.resvRepo.findAndCount({
      where: { userId, status: In(['completed', 'no_show', 'cancelled']) },
      order: { date: 'DESC', startHour: 'DESC', id: 'DESC' },
      skip: (page - 1) * HISTORY_PAGE_SIZE,
      take: HISTORY_PAGE_SIZE,
    });
    return { items, total };
  }

  // ===== 取消 / 复用 =====

  /** 仅未开始的 booked 可取消 */
  async cancel(userId: number, reservationId: number): Promise<Reservation> {
    const resv = await this.resvRepo.findOneBy({ id: reservationId, userId });
    if (!resv) throw new NotFoundException('预约不存在');
    if (resv.status !== 'booked') throw new ConflictException('仅已预约未开始的记录可取消');
    if (this.slotStartTime(resv.date, resv.startHour).getTime() <= Date.now()) {
      throw new ConflictException('预约已开始，无法取消');
    }
    resv.status = 'cancelled';
    resv.cancelledAt = new Date();
    return this.resvRepo.save(resv);
  }

  /**
   * 历史复用：取原预约的座位/日期/时段重新预约。
   * schema 对 (seatId, date, startHour) 唯一，复用原行重新激活（避免唯一索引冲突），
   * 重新做可约性/冲突/开放时间校验。
   */
  async rebook(userId: number, reservationId: number): Promise<Reservation> {
    const old = await this.resvRepo.findOneBy({ id: reservationId, userId });
    if (!old) throw new NotFoundException('预约不存在');
    if (old.status === 'booked' || old.status === 'checked_in') {
      throw new ConflictException('当前预约仍有效，无需重新预约');
    }

    const { date, startHour, endHour } = old;
    this.assertValidSlot(date, startHour, endHour);

    const maxHours = await this.configService.getInt('BOOKING_MAX_HOURS', 4);
    if (endHour - startHour > maxHours) {
      throw new BadRequestException(`单次预约时长不能超过 ${maxHours} 小时`);
    }

    await this.assertNotViolationBanned(userId);

    const seat = await this.spacesService.findSeatById(old.seatId);
    if (!seat.isActive || seat.status !== 'available') {
      throw new ConflictException('该座位当前不可预约');
    }
    const space = seat.space;
    if (startHour < this.parseHour(space.openTime) || endHour > this.parseHour(space.closeTime)) {
      throw new BadRequestException(`空间开放时间为 ${space.openTime}-${space.closeTime}，预约时段不在开放范围内`);
    }
    if (await this.hasConflict(old.seatId, space.id, date, startHour, endHour)) {
      throw new ConflictException('该座位在该时段已被预约或整教室占用');
    }

    old.status = 'booked';
    old.cancelledAt = null;
    old.noShowAt = null;
    old.checkInAt = null;
    old.checkInCode = '';
    old.remindBeforeSent = false;
    old.remindAfterSent = false;
    try {
      return await this.resvRepo.save(old);
    } catch (e) {
      if (this.isUniqueViolation(e)) {
        throw new ConflictException('该座位该时段已被预约');
      }
      throw e;
    }
  }

  // ===== 动态码 / 统计 =====

  /**
   * 与教室关联的动态签到码：'A' + spaceId + 日期稳定哈希（4 位数字）。
   * 确定性算法：对 `${spaceId}-${date}` 做字符求和取模 10000。
   * 同空间同日生成同一编码（空间内座位共享码）。
   */
  getDynamicCode(spaceId: number, date: string): { code: string } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('日期格式必须为 YYYY-MM-DD');
    }
    const s = `${spaceId}-${date}`;
    let sum = 0;
    for (let i = 0; i < s.length; i++) {
      sum = (sum + s.charCodeAt(i)) % 10000;
    }
    return { code: `A${spaceId}${String(sum % 10000).padStart(4, '0')}` };
  }

  /**
   * 教室屏幕用签到二维码（SVG）：内容与当日动态码一致，方便学生扫码签到。
   * 确定性：同一 (spaceId, date) 生成同一二维码，教室屏幕当日保持不变。
   */
  async getQrCode(spaceId: number, date: string): Promise<{ code: string; svg: string }> {
    const { code } = this.getDynamicCode(spaceId, date);
    const svg = await QRCode.toString(code, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#000000', light: '#ffffff' },
    });
    return { code, svg };
  }

  /** 运营统计：按空间统计全部预约数 / no_show 数 / 签到数（M1-11） */
  async stats(): Promise<ReservationStatsRow[]> {
    const spaces = await this.spaceRepo.find({ order: { id: 'ASC' } });
    const rows: ReservationStatsRow[] = [];
    for (const s of spaces) {
      rows.push({
        spaceId: s.id,
        code: s.code,
        name: s.name,
        bookingCount: await this.resvRepo.countBy({ spaceId: s.id }),
        noShowCount: await this.resvRepo.countBy({ spaceId: s.id, status: 'no_show' }),
        checkedInCount: await this.resvRepo.countBy({ spaceId: s.id, status: 'checked_in' }),
      });
    }
    return rows;
  }

  // ===== 跨模块：维修下架导致预约失效（M3 集成） =====

  /**
   * M3 集成接口：座位因维修下架后，处置该座位上已有的预约。
   *
   * 规则（公平性约定，见 ADR-0005）：
   * - 尚未开始的 booked → 置 cancelled 并返回给调用方通知，**不记违约**（非用户原因）
   * - 已签到的 checked_in → 不取消，返回 ongoing=true 交人工协调（人已在座位上）
   * - 其它状态 → 忽略
   *
   * 为什么放在 M1 而不是让 M3 直接改 reservations 表：
   * 预约数据属主是 M1，跨模块只能调公开方法（AGENTS.md 模块边界约定）。
   *
   * 取消原因由调用方（M3）写入自己的工作单事件，本表不新增列，
   * 避免为一次集成变更 M1 的核心表结构。
   */
  async cancelForSeatsUnderMaintenance(seatIds: number[]): Promise<MaintenanceCancelledReservation[]> {
    if (!seatIds.length) return [];
    const now = Date.now();
    const rows = await this.resvRepo.find({
      where: { seatId: In(seatIds), status: In(ACTIVE_RESERVATION_STATUSES) },
    });
    const affected: MaintenanceCancelledReservation[] = [];
    for (const r of rows) {
      const startAt = this.slotStartTime(r.date, r.startHour);
      const endAt = this.slotStartTime(r.date, r.endHour);
      if (endAt.getTime() <= now) continue; // 时段已结束，无需处置

      const detail: MaintenanceCancelledReservation = {
        id: r.id,
        userId: r.userId,
        seatId: r.seatId,
        seatNo: r.seatNo,
        spaceName: r.spaceName,
        date: r.date,
        startHour: r.startHour,
        endHour: r.endHour,
        ongoing: false,
        cancelled: false,
      };

      if (r.status === 'checked_in' || startAt.getTime() <= now) {
        // 已经开场或已签到：人不该被一纸系统消息赶走，标记为需人工介入
        detail.ongoing = true;
        affected.push(detail);
        continue;
      }

      r.status = 'cancelled';
      r.cancelledAt = new Date();
      await this.resvRepo.save(r);
      detail.cancelled = true;
      affected.push(detail);
    }
    return affected;
  }

  /**
   * 运营看板统计（M1-11 增强）：今天起 N 天的预约量、座位利用率与时段热力。
   * 口径：
   *   - 窗口 = 今天起未来 N 天（含今天），聚焦预约运营（学生通常预订未来日期）
   *   - 有效预约 = 状态非 cancelled（no_show / checked_in / completed 均计入）
   *   - 座位利用率 = 有效预约座位小时数 / (启用座位 × 每日开放时长 × 天数)
   */
  async statsOverview(days = 7): Promise<StatsOverview> {
    const span = Math.min(90, Math.max(1, Math.floor(Number(days)) || 7));
    const fromDate = this.formatDate(new Date());
    const to = new Date();
    to.setDate(to.getDate() + (span - 1));
    const toDate = this.formatDate(to);

    const spaces = await this.spaceRepo.find({ order: { id: 'ASC' } });
    const reservations = await this.resvRepo.find({ where: { date: Between(fromDate, toDate) } });
    const effective = reservations.filter((r) => r.status !== 'cancelled');

    const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
    const daily: Array<{ date: string; count: number }> = [];
    for (let i = 0; i < span; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      daily.push({ date: this.formatDate(d), count: 0 });
    }
    const dailyMap = new Map(daily.map((d) => [d.date, d]));
    for (const r of effective) {
      const day = dailyMap.get(r.date);
      if (day) day.count += 1;
      for (let h = r.startHour; h < r.endHour; h++) {
        if (h >= 0 && h < 24) hourly[h].count += 1;
      }
    }

    const rows: StatsOverviewSpaceRow[] = [];
    let totalSeats = 0;
    let totalSeatHours = 0;
    let totalCapacityHours = 0;
    for (const s of spaces) {
      const seats = await this.seatRepo.countBy({ spaceId: s.id, isActive: true });
      const openHours = Math.max(1, this.parseHour(s.closeTime) - this.parseHour(s.openTime));
      const mine = effective.filter((r) => r.spaceId === s.id);
      const seatHours = mine.reduce((sum, r) => sum + Math.max(0, r.endHour - r.startHour), 0);
      const capacityHours = seats * openHours * span;

      totalSeats += seats;
      totalSeatHours += seatHours;
      totalCapacityHours += capacityHours;
      rows.push({
        spaceId: s.id,
        code: s.code,
        name: s.name,
        seats,
        bookingCount: mine.length,
        noShowCount: mine.filter((r) => r.status === 'no_show').length,
        checkedInCount: mine.filter((r) => r.status === 'checked_in').length,
        seatHours,
        capacityHours,
        utilization: this.percent(seatHours, capacityHours),
      });
    }

    return {
      days: span,
      fromDate,
      toDate,
      totals: {
        spaces: spaces.length,
        seats: totalSeats,
        reservations: effective.length,
        noShow: effective.filter((r) => r.status === 'no_show').length,
        checkedIn: effective.filter((r) => r.status === 'checked_in').length,
        cancelled: reservations.length - effective.length,
        seatHours: totalSeatHours,
        capacityHours: totalCapacityHours,
        utilization: this.percent(totalSeatHours, totalCapacityHours),
      },
      spaces: rows,
      hourly,
      daily,
    };
  }

  private percent(part: number, total: number): number {
    return total > 0 ? Number(((part / total) * 100).toFixed(1)) : 0;
  }

  private formatDate(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // ===== 内部工具 =====

  /**
   * 冲突检测（searchSeats 与 bookSeat 共用）：
   *   a) Reservation：同 seatId + 同 date + 时段重叠 + status in ('booked','checked_in')
   *   b) RoomBookingRequest（M2 集成读取侧）：同 spaceId + 同 date + 时段重叠 + status='approved'
   */
  private async hasConflict(
    seatId: number,
    spaceId: number,
    date: string,
    startHour: number,
    endHour: number,
  ): Promise<boolean> {
    const resvCount = await this.resvRepo
      .createQueryBuilder('r')
      .where('r.seatId = :seatId', { seatId })
      .andWhere('r.date = :date', { date })
      .andWhere('r.startHour < :endHour', { endHour })
      .andWhere('r.endHour > :startHour', { startHour })
      .andWhere('r.status IN (:...statuses)', { statuses: ACTIVE_RESERVATION_STATUSES })
      .getCount();
    if (resvCount > 0) return true;

    const roomCount = await this.roomReqRepo
      .createQueryBuilder('rb')
      .where('rb.spaceId = :spaceId', { spaceId })
      .andWhere('rb.date = :date', { date })
      .andWhere('rb.startHour < :endHour', { endHour })
      .andWhere('rb.endHour > :startHour', { startHour })
      .andWhere('rb.status = :status', { status: 'approved' })
      .getCount();
    return roomCount > 0;
  }

  /** 校验 date 为 YYYY-MM-DD、startHour/endHour 为整点且 0<=startHour<endHour<=24 */
  private assertValidSlot(date: string, startHour: number, endHour: number): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('日期格式必须为 YYYY-MM-DD');
    }
    if (!Number.isInteger(startHour) || !Number.isInteger(endHour)) {
      throw new BadRequestException('预约时段必须为整点');
    }
    if (startHour < 0 || endHour > 24 || startHour >= endHour) {
      throw new BadRequestException('预约时段不合法');
    }
  }

  /** 数据库唯一约束冲突（SQLite / PostgreSQL 的错误码或消息） */
  private isUniqueViolation(e: unknown): boolean {
    const err = e as {
      code?: string;
      message?: string;
      driverError?: { code?: string; message?: string };
    };
    const code = err?.code ?? err?.driverError?.code ?? '';
    const message = `${err?.message ?? ''} ${err?.driverError?.message ?? ''}`;
    return (
      code === 'SQLITE_CONSTRAINT' ||
      code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      code === '23505' ||
      /UNIQUE constraint failed/i.test(message) ||
      /duplicate key value/i.test(message)
    );
  }

  /**
   * 违约限制（B-2）：统计该用户当月违约次数，达到 maxViolationsPerMonth（默认 3）后禁止预约。
   * 禁止时长为 violationBanDays（默认 7）天，从当月最近一次违约起算；跨月重新计数。
   * 两个参数均从系统配置读取，缺省时使用默认值。
   */
  private async assertNotViolationBanned(userId: number): Promise<void> {
    const maxViolations = await this.configService.getInt('maxViolationsPerMonth', 3);
    const banDays = await this.configService.getInt('violationBanDays', 7);
    if (maxViolations <= 0 || banDays <= 0) return;

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();

    const violations = await this.violRepo.find({ where: { userId } });
    const inMonth = violations.filter((v) => {
      const t = new Date(v.createdAt).getTime();
      return t >= monthStart && t < nextMonthStart;
    });
    if (inMonth.length < maxViolations) return;

    const latest = inMonth.reduce((max, v) => Math.max(max, new Date(v.createdAt).getTime()), 0);
    const banUntil = latest + banDays * 24 * 3600 * 1000;
    if (now.getTime() >= banUntil) return;

    const daysLeft = Math.ceil((banUntil - now.getTime()) / (24 * 3600 * 1000));
    throw new ForbiddenException(
      `本月违约 ${inMonth.length} 次已达上限，${daysLeft} 天后可再次预约`,
    );
  }

  /** 解析 HH:mm → 小时数（如 '08:00' → 8） */
  private parseHour(hhmm: string): number {
    const h = Number(hhmm.slice(0, 2));
    return Number.isNaN(h) ? 0 : h;
  }

  /** 预约时段开始时刻（本地时间） */
  private slotStartTime(date: string, hour: number): Date {
    return new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`);
  }
}
