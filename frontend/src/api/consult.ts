import http from './http'
import type { Reservation } from './types'

/**
 * WF-1 在线咨询 API
 * 对照 backend/src/modules/wf-consult/consult.controller.ts（前缀 /wf1/consult）
 */

/** 咨询工单状态 */
export type ConsultTicketStatus = 'open' | 'escalated' | 'replied' | 'closed'

/** 咨询意图（后端 detectIntent 结果） */
export type ConsultIntent =
  | 'query_seats'
  | 'query_my_reservations'
  | 'query_room_requests'
  | 'query_work_orders'
  | 'howto'
  | 'book_seat'
  | 'cancel_reservation'
  | 'handoff'
  | 'unknown'

/** 会话消息角色：user 用户 / assistant 机器人 / agent 人工 */
export type ConsultMessageRole = 'user' | 'assistant' | 'agent'

/** 咨询工单（ConsultTicket 实体） */
export interface ConsultTicket {
  id: number
  userId: number
  userName: string
  department: string
  question: string
  intent: string
  status: ConsultTicketStatus
  answer: string
  escalateReason: string
  replyContent: string
  repliedBy: number | null
  repliedAt: Date | null
  rating: number | null
  ratingComment: string
  closedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** 会话消息（ConsultMessage 实体） */
export interface ConsultMessage {
  id: number
  ticketId: number
  role: ConsultMessageRole
  content: string
  intent: string
  createdAt: Date
}

/** 机器人回答附带的时段信息 */
export interface ConsultSlot {
  date: string
  startHour: number
  endHour: number
}

/** 机器人回答附带的座位摘要 */
export interface ConsultSeatBrief {
  seatId: number
  spaceName: string
  seatNo: string
  hasSocket: boolean
}

/** 机器人回答附带的业务数据（各类意图字段不同） */
export interface ConsultData {
  slot?: ConsultSlot
  total?: number
  seats?: ConsultSeatBrief[]
  items?: Record<string, unknown>[]
  action?: string
  entry?: string
}

/** 提问入参：不传 ticketId 表示新建会话 */
export interface AskParams {
  content: string
  ticketId?: number
}

/** 提问结果 */
export interface AskResult {
  ticketId: number
  ticketStatus: ConsultTicketStatus
  intent: ConsultIntent
  answer: string
  suggestions: string[]
  requiresConfirmation: boolean
  data?: ConsultData
}

/** 工单详情（含消息列表） */
export interface ConsultDetail {
  ticket: ConsultTicket
  messages: ConsultMessage[]
}

/** 代为预约入参：不传 confirmed 只返回确认摘要 */
export interface BookActionParams {
  seatId: number
  date: string
  startHour: number
  endHour: number
  confirmed?: boolean
}

/** 代为预约结果 */
export interface BookActionResult {
  requiresConfirmation: boolean
  summary: string
  seat?: { seatId: number; seatNo: string; spaceId: number; spaceName: string }
  reservation?: Reservation
}

/** 代为取消入参：不传 confirmed 只返回确认摘要 */
export interface CancelActionParams {
  reservationId: number
  confirmed?: boolean
}

/** 代为取消结果 */
export interface CancelActionResult {
  requiresConfirmation: boolean
  summary: string
  reservation?: Reservation | { id: number; date: string; startHour: number; endHour: number; spaceName: string; seatNo: string }
}

/** 发起咨询或继续会话：POST /wf1/consult/messages */
export function ask(data: AskParams): Promise<AskResult> {
  return http.post('/wf1/consult/messages', data).then((r) => r.data)
}

/** 我的咨询工单：GET /wf1/consult/tickets/mine */
export function mine(): Promise<ConsultTicket[]> {
  return http.get('/wf1/consult/tickets/mine').then((r) => r.data)
}

/** 咨询工单队列（运营/管理员）：GET /wf1/consult/tickets?status= */
export function queue(status?: string): Promise<ConsultTicket[]> {
  return http.get('/wf1/consult/tickets', { params: status ? { status } : undefined }).then((r) => r.data)
}

/** 工单详情（含消息）：GET /wf1/consult/tickets/:id */
export function detail(id: number): Promise<ConsultDetail> {
  return http.get(`/wf1/consult/tickets/${id}`).then((r) => r.data)
}

/** 人工回复：POST /wf1/consult/tickets/:id/reply（运营/管理员） */
export function reply(id: number, data: { content: string }): Promise<ConsultTicket> {
  return http.post(`/wf1/consult/tickets/${id}/reply`, data).then((r) => r.data)
}

/** 结单并评价：POST /wf1/consult/tickets/:id/close，rating 1-5 */
export function close(id: number, data?: { rating?: number; comment?: string }): Promise<ConsultTicket> {
  return http.post(`/wf1/consult/tickets/${id}/close`, data).then((r) => r.data)
}

/** 代为预约座位：POST /wf1/consult/actions/book（未传 confirmed 只返回摘要） */
export function bookSeatAction(data: BookActionParams): Promise<BookActionResult> {
  return http.post('/wf1/consult/actions/book', data).then((r) => r.data)
}

/** 代为取消预约：POST /wf1/consult/actions/cancel（未传 confirmed 只返回摘要） */
export function cancelReservationAction(data: CancelActionParams): Promise<CancelActionResult> {
  return http.post('/wf1/consult/actions/cancel', data).then((r) => r.data)
}
