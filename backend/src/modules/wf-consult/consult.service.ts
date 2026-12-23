import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ConsultTicket, ConsultTicketStatus } from '../../database/entities/consult-ticket.entity';
import { ConsultMessage } from '../../database/entities/consult-message.entity';
import { JwtUser } from '../../common/decorators/current-user.decorator';
import { NotificationsService } from '../../shared/notifications/notifications.service';
import { SpacesService } from '../../shared/spaces/spaces.service';
import { ReservationsService, SearchSeatItem } from '../m1-seats/reservations.service';
import { RoomRequestsService } from '../m2-rooms/room-requests.service';
import { WorkOrdersService } from '../m3-maintenance/work-orders.service';
import {
  ConsultIntent,
  describeSlot,
  detectIntent,
  parseSeatSlot,
  SeatSlotQuery,
} from './consult-intent';

/** 处理咨询工单所需的权限码（见 docs/public-contracts.md） */
const CONSULT_REPLY_PERMISSION = 'consult.reply';

/** 连续无法识别的次数上限，达到即转人工 */
const UNKNOWN_ESCALATE_THRESHOLD = 2;

const STATUS_LABEL: Record<string, string> = {
  booked: '已预约',
  checked_in: '已签到',
  cancelled: '已取消',
  no_show: '未签到',
  completed: '已完成',
};

export interface AskInput {
  content: string;
  ticketId?: number;
}

export interface AnswerPayload {
  answer: string;
  suggestions: string[];
  requiresConfirmation?: boolean;
  data?: unknown;
}

export interface AskResult {
  ticketId: number;
  ticketStatus: ConsultTicketStatus;
  intent: ConsultIntent;
  answer: string;
  suggestions: string[];
  requiresConfirmation: boolean;
  data?: unknown;
}

export interface BookSeatActionInput {
  seatId: number;
  date: string;
  startHour: number;
  endHour: number;
  confirmed?: boolean;
}

export interface CancelActionInput {
  reservationId: number;
  confirmed?: boolean;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function hhmm(hour: number): string {
  return `${pad(hour)}:00`;
}

/**
 * WF-1 咨询业务代理。
 * 约束（见 docs/workflows.md）：
 *  1. 只通过 M1/M2/M3 的公开 Service 取数，不直接查业务表；
 *  2. 意图不明确时追问，不擅自执行；
 *  3. 任何写操作必须经 confirmed=true 二次确认。
 */
@Injectable()
export class ConsultService {
  constructor(
    @InjectRepository(ConsultTicket) private readonly tickets: Repository<ConsultTicket>,
    @InjectRepository(ConsultMessage) private readonly messages: Repository<ConsultMessage>,
    private readonly reservations: ReservationsService,
    private readonly roomRequests: RoomRequestsService,
    private readonly workOrders: WorkOrdersService,
    private readonly spaces: SpacesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ===== 会话主流程 =====

  async ask(user: JwtUser, input: AskInput): Promise<AskResult> {
    const content = (input.content || '').trim();
    if (!content) throw new BadRequestException('请输入咨询内容');

    const ticket = await this.resolveTicket(user, input.ticketId);
    await this.messages.save(this.messages.create({ ticketId: ticket.id, role: 'user', content }));

    const intent = detectIntent(content);
    const payload = await this.buildAnswer(user, content, intent);
    await this.messages.save(
      this.messages.create({ ticketId: ticket.id, role: 'assistant', content: payload.answer, intent }),
    );

    ticket.intent = intent;
    ticket.answer = payload.answer;
    if (!ticket.question) ticket.question = content;
    ticket.unknownCount = intent === 'unknown' ? ticket.unknownCount + 1 : 0;

    if (ticket.status === 'replied') ticket.status = 'open';
    const needEscalate =
      intent === 'handoff' || (intent === 'unknown' && ticket.unknownCount >= UNKNOWN_ESCALATE_THRESHOLD);
    if (needEscalate && ticket.status !== 'escalated') {
      ticket.status = 'escalated';
      ticket.escalateReason = intent === 'handoff' ? '用户主动要求人工' : '连续多轮无法识别';
      await this.notifications.send(
        ticket.userId,
        'system',
        '咨询已转人工',
        '你的问题已转给管理员处理，回复后会通过站内通知告知你。',
      );
    }
    await this.tickets.save(ticket);

    return {
      ticketId: ticket.id,
      ticketStatus: ticket.status,
      intent,
      answer: payload.answer,
      suggestions: payload.suggestions,
      requiresConfirmation: payload.requiresConfirmation === true,
      data: payload.data,
    };
  }

  /** 写操作：预约（未确认只返回摘要，不落库） */
  async bookSeatAction(user: JwtUser, input: BookSeatActionInput) {
    if (!Number.isInteger(input.seatId) || input.seatId <= 0) {
      throw new BadRequestException('缺少有效的座位编号 seatId');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) {
      throw new BadRequestException('日期格式应为 YYYY-MM-DD');
    }
    if (!(input.startHour >= 0 && input.endHour <= 24 && input.startHour < input.endHour)) {
      throw new BadRequestException('时段不合法：需满足 0 ≤ startHour < endHour ≤ 24');
    }

    const seat = await this.spaces.findSeatById(input.seatId);
    const spaceName = seat.space?.name ?? '';
    const summary = `将预约 ${spaceName} ${seat.seatNo}，时段 ${input.date} ${hhmm(input.startHour)}-${hhmm(input.endHour)}`;

    if (!input.confirmed) {
      return {
        requiresConfirmation: true,
        summary,
        seat: { seatId: seat.id, seatNo: seat.seatNo, spaceId: seat.spaceId, spaceName },
      };
    }

    const reservation = await this.reservations.bookSeat(
      user.userId,
      { seatId: input.seatId, date: input.date, startHour: input.startHour, endHour: input.endHour },
      { department: user.department },
    );
    return { requiresConfirmation: false, summary, reservation };
  }

  /** 写操作：取消预约（未确认只返回摘要） */
  async cancelReservationAction(user: JwtUser, input: CancelActionInput) {
    if (!Number.isInteger(input.reservationId) || input.reservationId <= 0) {
      throw new BadRequestException('缺少有效的预约编号 reservationId');
    }
    const list = await this.reservations.listMyReservations(user.userId, {});
    const target = list.find((r) => r.id === input.reservationId);
    if (!target) throw new NotFoundException('预约不存在或不属于你');
    if (target.status !== 'booked' && target.status !== 'checked_in') {
      throw new ConflictException('当前状态的预约不能取消');
    }

    const summary = `将取消 ${target.date} ${hhmm(target.startHour)}-${hhmm(target.endHour)} ${target.spaceName} ${target.seatNo}`;
    if (!input.confirmed) {
      return {
        requiresConfirmation: true,
        summary,
        reservation: {
          id: target.id,
          date: target.date,
          startHour: target.startHour,
          endHour: target.endHour,
          spaceName: target.spaceName,
          seatNo: target.seatNo,
        },
      };
    }
    const reservation = await this.reservations.cancel(user.userId, input.reservationId);
    return { requiresConfirmation: false, summary, reservation };
  }

  // ===== 人工处理 =====

  async reply(ticketId: number, operator: JwtUser, content: string) {
    this.assertOperator(operator);
    const text = (content || '').trim();
    if (!text) throw new BadRequestException('回复内容不能为空');

    const ticket = await this.getTicket(ticketId);
    if (ticket.status === 'closed') throw new ConflictException('该咨询已关闭，无法回复');

    ticket.replyContent = text;
    ticket.repliedBy = operator.userId;
    ticket.repliedAt = new Date();
    ticket.status = 'replied';
    await this.tickets.save(ticket);
    await this.messages.save(this.messages.create({ ticketId, role: 'agent', content: text }));
    await this.notifications.send(ticket.userId, 'system', '收到管理员回复', text);
    return ticket;
  }

  async close(ticketId: number, user: JwtUser, input: { rating?: number; comment?: string } = {}) {
    const ticket = await this.getTicket(ticketId);
    if (ticket.userId !== user.userId && !this.isOperator(user)) {
      throw new ForbiddenException('只能关闭自己的咨询');
    }
    if (ticket.status === 'closed') throw new ConflictException('该咨询已关闭');
    if (input.rating !== undefined && (input.rating < 1 || input.rating > 5)) {
      throw new BadRequestException('评价需为 1-5');
    }

    ticket.status = 'closed';
    ticket.closedAt = new Date();
    ticket.rating = input.rating ?? null;
    ticket.ratingComment = input.comment ?? '';
    return this.tickets.save(ticket);
  }

  async listMine(userId: number) {
    return this.tickets.find({ where: { userId }, order: { id: 'DESC' }, take: 50 });
  }

  async listQueue(operator: JwtUser, status?: string) {
    this.assertOperator(operator);
    if (status && status !== 'all') {
      return this.tickets.find({
        where: { status: status as ConsultTicketStatus },
        order: { id: 'DESC' },
        take: 100,
      });
    }
    if (status === 'all') {
      return this.tickets.find({ order: { id: 'DESC' }, take: 100 });
    }
    return this.tickets.find({ where: { status: 'escalated' }, order: { id: 'DESC' }, take: 100 });
  }

  async detail(ticketId: number, user: JwtUser) {
    const ticket = await this.getTicket(ticketId);
    if (ticket.userId !== user.userId && !this.isOperator(user)) {
      throw new ForbiddenException('无权查看该咨询');
    }
    const messages = await this.messages.find({ where: { ticketId }, order: { id: 'ASC' } });
    return { ticket, messages };
  }

  // ===== 内部 =====

  private async getTicket(ticketId: number): Promise<ConsultTicket> {
    const ticket = await this.tickets.findOneBy({ id: ticketId });
    if (!ticket) throw new NotFoundException('咨询工单不存在');
    return ticket;
  }

  private async resolveTicket(user: JwtUser, ticketId?: number): Promise<ConsultTicket> {
    if (ticketId) {
      const ticket = await this.tickets.findOneBy({ id: ticketId, userId: user.userId });
      if (!ticket) throw new NotFoundException('咨询会话不存在');
      if (ticket.status === 'closed') throw new ConflictException('该咨询已关闭，请新建会话');
      return ticket;
    }
    return this.tickets.save(
      this.tickets.create({
        userId: user.userId,
        userName: user.name,
        department: user.department,
        status: 'open',
        intent: 'unknown',
        unknownCount: 0,
      }),
    );
  }

  private isOperator(user: JwtUser): boolean {
    return (user.permissions || []).includes(CONSULT_REPLY_PERMISSION);
  }

  private assertOperator(user: JwtUser): void {
    if (!this.isOperator(user)) {
      throw new ForbiddenException('仅拥有咨询回复权限的运营或管理员可处理咨询工单');
    }
  }

  private async buildAnswer(
    user: JwtUser,
    content: string,
    intent: ConsultIntent,
  ): Promise<AnswerPayload> {
    switch (intent) {
      case 'query_seats':
        return this.answerSeats(user, content);
      case 'query_my_reservations':
        return this.answerMyReservations(user);
      case 'query_room_requests':
        return this.answerRoomRequests(user);
      case 'check_room_availability':
        return this.answerRoomAvailability(content);
      case 'query_work_orders':
        return this.answerWorkOrders(user);
      case 'howto':
        return this.answerHowto(content);
      case 'book_seat':
        return {
          answer:
            '预约需要你先确认座位和时段。请在「座位搜索」选定日期时段后提交；如果直接告诉我座位号与时段，我会先给出确认摘要，你确认后才会真正下单。',
          suggestions: ['今天有空座吗', '我的预约', '预约规则'],
          requiresConfirmation: true,
          data: { action: 'book', entry: '/m1' },
        };
      case 'cancel_reservation':
        return {
          answer:
            '取消预约请到「我的预约」操作；也可以把预约编号告诉我，我会先给出确认摘要，你确认后再取消。',
          suggestions: ['我的预约', '今天有空座吗'],
          requiresConfirmation: true,
          data: { action: 'cancel', entry: '/m1/my' },
        };
      case 'handoff':
        return {
          answer: '已为你转接人工处理，管理员回复后会通过站内通知告知你。',
          suggestions: ['我的预约', '今天有空座吗'],
        };
      default:
        return {
          answer:
            '我还不太确定你想做什么。可以这样问我：① 今天哪里有空的座位 ② 我的预约状态 ③ 我的报修工单 ④ 预约规则。也可以回复「人工」转给管理员。',
          suggestions: ['今天有空座吗', '我的预约', '我的报修工单', '人工'],
        };
    }
  }

  private async answerSeats(user: JwtUser, content: string): Promise<AnswerPayload> {
    const slot: SeatSlotQuery = parseSeatSlot(content, new Date());
    let seats: SearchSeatItem[];
    try {
      seats = await this.reservations.searchSeats(
        { date: slot.date, startHour: slot.startHour, endHour: slot.endHour },
        { department: user.department },
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : '时段解析失败';
      return {
        answer: `没能按这个时段查询：${message}。可以换个说法，例如「明天下午3点有空座吗」。`,
        suggestions: ['今天有空座吗', '明天下午3点有空座吗'],
      };
    }

    const top = seats.slice(0, 5).map((s) => ({
      seatId: s.seatId,
      spaceName: s.spaceName,
      seatNo: s.seatNo,
      hasSocket: s.hasSocket,
    }));

    if (seats.length === 0) {
      return {
        answer: `${describeSlot(slot)} 暂无可预约座位，可以换个时段或自习室试试。`,
        suggestions: ['我的预约', '预约规则'],
        data: { slot, total: 0, seats: [] },
      };
    }

    const list = top
      .map((s) => `${s.spaceName} ${s.seatNo}${s.hasSocket ? '（靠插座）' : ''}`)
      .join('；');
    return {
      answer: `${describeSlot(slot)} 有 ${seats.length} 个可预约座位，例如：${list}。到「座位搜索」可直接下单。`,
      suggestions: ['我的预约', '预约规则'],
      data: { slot, total: seats.length, seats: top },
    };
  }

  private async answerMyReservations(user: JwtUser): Promise<AnswerPayload> {
    const list = await this.reservations.listMyReservations(user.userId, {});
    const active = list.filter((r) => r.status === 'booked' || r.status === 'checked_in');
    if (active.length === 0) {
      return {
        answer: '你当前没有进行中的预约。需要的话我可以帮你找空座。',
        suggestions: ['今天有空座吗', '预约规则'],
        data: { total: 0, items: [] },
      };
    }
    const items = active.slice(0, 5).map((r) => ({
      id: r.id,
      date: r.date,
      startHour: r.startHour,
      endHour: r.endHour,
      spaceName: r.spaceName,
      seatNo: r.seatNo,
      status: r.status,
    }));
    const text = items
      .map(
        (r) =>
          `${r.date} ${hhmm(r.startHour)}-${hhmm(r.endHour)} ${r.spaceName} ${r.seatNo}（${STATUS_LABEL[r.status] || r.status}）`,
      )
      .join('；');
    return {
      answer: `你有 ${active.length} 条进行中的预约：${text}。`,
      suggestions: ['今天有空座吗', '预约规则'],
      data: { total: active.length, items },
    };
  }

  /**
   * 查某教室某时段是否被整教室申请占用。
   * 只读：调用 WF-4 的 findApprovedConflict，不替用户提交申请。
   */
  private async answerRoomAvailability(content: string): Promise<AnswerPayload> {
    const slot = parseSeatSlot(content, new Date());
    const rooms = await this.spaces.findAll({ type: 'classroom' });
    if (!rooms.length) {
      return {
        answer: '当前没有可预约的教室，请联系管理员登记教室。',
        suggestions: ['今天有空座吗', '人工'],
      };
    }

    // 从问题里提取教室编号/名称关键词，如 "301"、"CLASS-301"
    const tokens = content.match(/[A-Za-z]{2,}-?\d+|\d{2,4}/g) || [];
    const matched = rooms.find((r) =>
      tokens.some(
        (t) => r.name.includes(t) || r.code.toLowerCase().includes(t.toLowerCase()),
      ),
    );

    if (!matched) {
      const names = rooms
        .slice(0, 5)
        .map((r) => `${r.name}（${r.code}）`)
        .join('、');
      return {
        answer: `你说的教室我没定位到。当前可预约的教室有：${names}。可以说「301 教室明天下午3点能用吗」。`,
        suggestions: [`${rooms[0].name} 明天下午3点能用吗`],
        data: { total: rooms.length, rooms: rooms.slice(0, 5).map((r) => ({ id: r.id, name: r.name, code: r.code })) },
      };
    }

    const conflict = await this.roomRequests.findApprovedConflict(
      matched.id,
      slot.date,
      slot.startHour,
      slot.endHour,
    );
    if (conflict) {
      return {
        answer: `${matched.name} 在 ${describeSlot(slot)} 已被申请单 ${conflict.requestCode} 占用，建议换个时段或换教室。`,
        suggestions: [`${matched.name} 明天上午9点能用吗`, '我的教室申请'],
        data: { room: { id: matched.id, name: matched.name }, slot, occupied: true },
      };
    }
    return {
      answer: `${matched.name} 在 ${describeSlot(slot)} 没有整教室占用，可以在「教室申请」提交，审批通过后该室座位会被整体占用。`,
      suggestions: ['我的教室申请', '预约规则'],
      data: { room: { id: matched.id, name: matched.name }, slot, occupied: false },
    };
  }

  private async answerRoomRequests(user: JwtUser): Promise<AnswerPayload> {
    const list = await this.roomRequests.listMine(user.userId, {});
    if (!list.length) {
      return {
        answer: '你还没有整教室预约申请记录。需要的话可在「教室申请」提交。',
        suggestions: ['预约规则', '我的预约'],
        data: { total: 0, items: [] },
      };
    }
    const items = list.slice(0, 5).map((r) => ({
      id: r.id,
      requestCode: r.requestCode,
      spaceName: r.spaceName,
      date: r.date,
      startHour: r.startHour,
      endHour: r.endHour,
      status: r.status,
    }));
    const text = items
      .map(
        (r) =>
          `${r.requestCode} ${r.spaceName} ${r.date} ${hhmm(r.startHour)}-${hhmm(r.endHour)}（${r.status}）`,
      )
      .join('；');
    return {
      answer: `你最近的整教室申请：${text}。`,
      suggestions: ['我的预约', '预约规则'],
      data: { total: list.length, items },
    };
  }

  private async answerWorkOrders(user: JwtUser): Promise<AnswerPayload> {
    const list = await this.workOrders.listMine(user.userId, {});
    if (!list.length) {
      return {
        answer: '你还没有报修工单。发现设施故障可在「故障上报」提交。',
        suggestions: ['预约规则'],
        data: { total: 0, items: [] },
      };
    }
    const items = list.slice(0, 5).map((w) => ({
      id: w.id,
      workOrderNo: w.workOrderNo,
      title: w.title,
      status: w.status,
      description: w.description,
    }));
    const text = items.map((w) => `${w.workOrderNo} ${w.title}（${w.status}）`).join('；');
    return {
      answer: `你最近的报修工单：${text}。`,
      suggestions: ['我的预约'],
      data: { total: list.length, items },
    };
  }

  private answerHowto(content: string): AnswerPayload {
    if (/违约|没签到|未签到/.test(content)) {
      return {
        answer:
          '预约开始后 15 分钟未签到，预约会被自动取消并释放座位，同时记一次违约；请留意开始前 15 分钟与开始后 10 分钟的两条提醒。',
        suggestions: ['我的预约', '今天有空座吗'],
      };
    }
    if (/签到|动态码|二维码/.test(content)) {
      return {
        answer:
          '到馆后打开「我的预约」查看当日动态码录入，或用教室屏幕上的二维码扫码签到；签到码错误会提示失败，需要重新录入。',
        suggestions: ['我的预约', '今天有空座吗'],
      };
    }
    if (/开放|时间/.test(content)) {
      return {
        answer: '各自习室的开放时段见「座位搜索」列表；预约时段必须落在开放区间内。',
        suggestions: ['今天有空座吗'],
      };
    }
    if (/取消|退约/.test(content)) {
      return {
        answer: '在「我的预约」里点取消即可，座位会立即释放；已签到或已结束的预约不能取消。',
        suggestions: ['我的预约'],
      };
    }
    return {
      answer:
        '预约流程：座位搜索 → 选择日期与时段 → 预约 → 到馆签到。单次最多 4 小时（系统参数可调），同一座位同一时段只能存在一条预约；院系自习室仅对本院系开放。',
      suggestions: ['今天有空座吗', '我的预约'],
    };
  }
}
