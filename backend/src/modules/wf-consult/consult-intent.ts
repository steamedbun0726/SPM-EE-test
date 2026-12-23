/**
 * WF-1 咨询的意图识别与时段解析（纯函数，便于单元测试）。
 * 规则式实现，不依赖外部大模型；识别不了就追问或转人工。
 */

/** 咨询意图 */
export type ConsultIntent =
  | 'query_seats' // 查可用座位
  | 'query_my_reservations' // 查我的预约
  | 'query_room_requests' // 查我的整教室申请
  | 'check_room_availability' // 查某教室某时段是否被占用
  | 'query_work_orders' // 查我的报修工单
  | 'howto' // 规则/流程类问题
  | 'book_seat' // 想预约（写操作，需二次确认）
  | 'cancel_reservation' // 想取消（写操作，需二次确认）
  | 'handoff' // 明确要求人工
  | 'unknown'; // 无法识别

/** 查询时段 */
export interface SeatSlotQuery {
  date: string;
  startHour: number;
  endHour: number;
}

/** 单次可查询/可预约的最大小时数（与 M1 默认参数一致） */
const MAX_HOURS = 4;

/** 规则顺序即优先级：越具体的意图越靠前 */
const INTENT_RULES: Array<{ intent: ConsultIntent; pattern: RegExp }> = [
  { intent: 'handoff', pattern: /人工|客服|投诉|找人处理/ },
  { intent: 'cancel_reservation', pattern: /取消.*(预约|预订|座位)|退约|不去了/ },
  { intent: 'book_seat', pattern: /帮我(约|预约|订|预订)|我要(约|预约|预订)|替我(约|预约)|直接约/ },
  { intent: 'query_my_reservations', pattern: /我的(预约|预订|座位)|预约记录|我的预定/ },
  { intent: 'query_room_requests', pattern: /(教室|场地).*(申请|审批)|申请.*(进度|状态)/ },
  { intent: 'check_room_availability', pattern: /(教室|机房|场地|报告厅).*(能用|可用|空着|空|占用|被占|能不能用)/ },
  { intent: 'query_work_orders', pattern: /工单|报修|维修/ },
  { intent: 'query_seats', pattern: /空座|空位|有座|座位|自习|哪里.*(学|坐)/ },
  { intent: 'howto', pattern: /怎么|如何|规则|流程|开放时间|违约|多久|注意/ },
];

/** 识别意图；无法命中任何规则时返回 unknown */
export function detectIntent(text: string): ConsultIntent {
  const normalized = (text || '').trim();
  if (!normalized) return 'unknown';
  for (const rule of INTENT_RULES) {
    if (rule.pattern.test(normalized)) return rule.intent;
  }
  return 'unknown';
}

/** 本地时区 YYYY-MM-DD */
export function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toHour(raw: string, isPm: boolean): number {
  let n = Number(raw);
  if (!Number.isFinite(n)) return -1;
  if (isPm && n > 0 && n < 12) n += 12;
  return n;
}

function normalizeSlot(date: string, start: number, end: number): SeatSlotQuery {
  let s = Math.max(0, Math.min(23, Math.trunc(start)));
  let e = Math.max(s + 1, Math.min(24, Math.trunc(end)));
  if (e - s > MAX_HOURS) e = s + MAX_HOURS;
  if (s >= 23) {
    s = 22;
    e = 24;
  }
  return { date, startHour: s, endHour: e };
}

/**
 * 从自然语言解析查询日期与时段。
 * 支持：今天/明天/后天、YYYY-MM-DD、"14点到16点"、"下午3点"；
 * 未提及时段时取当前整点起的 2 小时（限制在 8:00-23:00 之间）。
 */
export function parseSeatSlot(text: string, now: Date): SeatSlotQuery {
  const input = text || '';
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (/后天/.test(input)) base.setDate(base.getDate() + 2);
  else if (/明天|明日/.test(input)) base.setDate(base.getDate() + 1);

  let date = formatDate(base);
  const explicitDate = input.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (explicitDate) {
    const month = String(Number(explicitDate[2])).padStart(2, '0');
    const day = String(Number(explicitDate[3])).padStart(2, '0');
    date = `${explicitDate[1]}-${month}-${day}`;
  }

  const isPm = /下午|晚上|傍晚|晚间/.test(input);
  const range = input.match(/(\d{1,2})\s*[点时]\s*(?:到|至|-|~)\s*(\d{1,2})\s*[点时]/);
  if (range) {
    const s = toHour(range[1], isPm);
    const e = toHour(range[2], isPm);
    if (s >= 0 && e > s) return normalizeSlot(date, s, e);
  }

  const single = input.match(/(\d{1,2})\s*[点时]/);
  if (single) {
    const s = toHour(single[1], isPm);
    if (s >= 0) return normalizeSlot(date, s, s + 2);
  }

  const fallbackStart = Math.min(Math.max(now.getHours(), 8), 21);
  return normalizeSlot(date, fallbackStart, fallbackStart + 2);
}

/** 时段转可读文案：2026-11-20 14:00-16:00 */
export function describeSlot(slot: SeatSlotQuery): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${slot.date} ${pad(slot.startHour)}:00-${pad(slot.endHour)}:00`;
}
