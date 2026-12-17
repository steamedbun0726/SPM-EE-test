import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * 咨询工单状态：
 *   open      进行中（多轮会话）
 *   escalated 已转人工，等待运营/管理员回复
 *   replied   人工已回复，等待用户结单
 *   closed    已关闭（含评价）
 */
export type ConsultTicketStatus = 'open' | 'escalated' | 'replied' | 'closed';

/**
 * 咨询工单（WF-1）。
 * 提问人姓名与院系做冗余快照，避免咨询模块反向依赖身份模块的查询接口。
 */
@Entity('consult_tickets')
export class ConsultTicket {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  userId: number;

  @Column({ default: '' })
  userName: string;

  @Column({ default: '' })
  department: string;

  /** 首个问题（用于工单列表展示） */
  @Column({ type: 'text', default: '' })
  question: string;

  /** 最近一次识别出的意图 */
  @Column({ default: 'unknown' })
  intent: string;

  @Index()
  @Column({ default: 'open' })
  status: ConsultTicketStatus;

  /** 最近一次自动答复内容 */
  @Column({ type: 'text', default: '' })
  answer: string;

  /** 转人工原因 */
  @Column({ default: '' })
  escalateReason: string;

  /** 连续未识别次数，达到阈值自动转人工 */
  @Column({ default: 0 })
  unknownCount: number;

  /** 人工回复内容 */
  @Column({ type: 'text', default: '' })
  replyContent: string;

  /** 回复人 userId，0 表示未回复 */
  @Column({ default: 0 })
  repliedBy: number;

  @Column({ type: 'datetime', nullable: true })
  repliedAt: Date | null;

  /** 结单评价 1-5 */
  @Column({ type: 'integer', nullable: true })
  rating: number | null;

  @Column({ default: '' })
  ratingComment: string;

  @Column({ type: 'datetime', nullable: true })
  closedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
