/**
 * Initial schema: users, threads, messages.
 *
 * SQLite does not support native uuid or boolean column types, so we model
 * uuids as TEXT and booleans as INTEGER (0/1). All timestamp columns are
 * unix epoch milliseconds for trivial sortability.
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class Initial0000011700000000000 implements MigrationInterface {
  name = 'Initial0000011700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "created_at" INTEGER NOT NULL,
        "last_seen_at" INTEGER NOT NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_users_created_at" ON "users" ("created_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "threads" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "user_id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "created_at" INTEGER NOT NULL,
        "updated_at" INTEGER NOT NULL,
        "message_count" INTEGER NOT NULL DEFAULT 0,
        "has_special" INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_threads_user_updated" ON "threads" ("user_id", "updated_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "messages" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "thread_id" TEXT NOT NULL,
        "role" TEXT NOT NULL,
        "content" TEXT NOT NULL,
        "mode" TEXT NOT NULL,
        "citations" TEXT NOT NULL DEFAULT '',
        "snippets" TEXT NOT NULL DEFAULT '',
        "created_at" INTEGER NOT NULL,
        FOREIGN KEY ("thread_id") REFERENCES "threads"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_messages_thread_created" ON "messages" ("thread_id", "created_at")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_messages_thread_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "messages"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_threads_user_updated"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "threads"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_users_created_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}
