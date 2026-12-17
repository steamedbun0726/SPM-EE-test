import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  Index,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { ConsultTicket } from './consult-ticket.entity';

/** 消息角色：用户提问 / 系统自动答复 / 人工客服答复 */
export type ConsultMessageRole = 'user' | 'assistant' | 'agent';

/** 咨询会话消息（多轮上下文） */
@Entity('consult_messages')
export class ConsultMessage {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  ticketId: number;

  @ManyToOne(() => ConsultTicket, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticketId' })
  ticket: ConsultTicket;

  @Column({ default: 'user' })
  role: ConsultMessageRole;

  @Column({ type: 'text' })
  content: string;

  /** 该轮识别出的意图（assistant 消息记录） */
  @Column({ default: '' })
  intent: string;

  @CreateDateColumn()
  createdAt: Date;
}
