import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * WF-1 咨询模块：咨询工单与消息表。
 * 可重复执行（IF NOT EXISTS）；兼容 SQLite（开发）与 PostgreSQL（生产）。
 */
export class Wf1Consult1790000000000 implements MigrationInterface {
  name = 'Wf1Consult1790000000000';

  private isPg(runner: QueryRunner): boolean {
    return (runner.connection.options as { type?: string }).type === 'postgres';
  }

  private id(runner: QueryRunner): string {
    return this.isPg(runner) ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  }

  private dt(runner: QueryRunner): string {
    return this.isPg(runner) ? 'TIMESTAMP' : 'datetime';
  }

  private now(runner: QueryRunner): string {
    return this.isPg(runner) ? 'DEFAULT NOW()' : "DEFAULT (datetime('now'))";
  }

  public async up(runner: QueryRunner): Promise<void> {
    const id = this.id(runner);
    const dt = this.dt(runner);
    const now = this.now(runner);

    await runner.query(`CREATE TABLE IF NOT EXISTS "consult_tickets" (
      "id" ${id},
      "userId" integer NOT NULL,
      "userName" varchar NOT NULL DEFAULT '',
      "department" varchar NOT NULL DEFAULT '',
      "question" text NOT NULL DEFAULT '',
      "intent" varchar NOT NULL DEFAULT 'unknown',
      "status" varchar NOT NULL DEFAULT 'open',
      "answer" text NOT NULL DEFAULT '',
      "escalateReason" varchar NOT NULL DEFAULT '',
      "unknownCount" integer NOT NULL DEFAULT 0,
      "replyContent" text NOT NULL DEFAULT '',
      "repliedBy" integer NOT NULL DEFAULT 0,
      "repliedAt" ${dt} NULL,
      "rating" integer NULL,
      "ratingComment" varchar NOT NULL DEFAULT '',
      "closedAt" ${dt} NULL,
      "createdAt" ${dt} NOT NULL ${now},
      "updatedAt" ${dt} NOT NULL ${now}
    )`);

    await runner.query(`CREATE INDEX IF NOT EXISTS "IDX_consult_tickets_user" ON "consult_tickets" ("userId")`);
    await runner.query(`CREATE INDEX IF NOT EXISTS "IDX_consult_tickets_status" ON "consult_tickets" ("status")`);

    await runner.query(`CREATE TABLE IF NOT EXISTS "consult_messages" (
      "id" ${id},
      "ticketId" integer NOT NULL,
      "role" varchar NOT NULL DEFAULT 'user',
      "content" text NOT NULL,
      "intent" varchar NOT NULL DEFAULT '',
      "createdAt" ${dt} NOT NULL ${now},
      CONSTRAINT "FK_consult_messages_ticket" FOREIGN KEY ("ticketId")
        REFERENCES "consult_tickets" ("id") ON DELETE CASCADE
    )`);

    await runner.query(`CREATE INDEX IF NOT EXISTS "IDX_consult_messages_ticket" ON "consult_messages" ("ticketId")`);
  }

  public async down(runner: QueryRunner): Promise<void> {
    await runner.query(`DROP TABLE IF EXISTS "consult_messages"`);
    await runner.query(`DROP TABLE IF EXISTS "consult_tickets"`);
  }
}
