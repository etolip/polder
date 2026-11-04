/**
 * Tables of a removed feature (requests to hosted models): a per-user
 * monthly quota and an append-only audit trail that stored SHA-256 hashes
 * (peppered) only, never plaintext.
 *
 * Nothing reads or writes them any more. The migration stays in the chain so
 * existing databases upgrade unchanged and a fresh install gets the same
 * schema.
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class Specials0000021700000000000 implements MigrationInterface {
  name = 'Specials0000021700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "specials_quota" (
        "user_id" TEXT PRIMARY KEY NOT NULL,
        "period_start_at" INTEGER NOT NULL,
        "total_used" INTEGER NOT NULL DEFAULT 0,
        "anthropic_used" INTEGER NOT NULL DEFAULT 0,
        "openai_used" INTEGER NOT NULL DEFAULT 0,
        "google_used" INTEGER NOT NULL DEFAULT 0
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "specials_audit_log" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "user_id" TEXT NOT NULL,
        "created_at" INTEGER NOT NULL,
        "provider" TEXT NOT NULL,
        "model" TEXT NOT NULL,
        "prompt_hash" TEXT NOT NULL,
        "answer_hash" TEXT NOT NULL DEFAULT '',
        "request_id" TEXT NOT NULL DEFAULT '',
        "cancelled" INTEGER NOT NULL DEFAULT 0,
        "error_message" TEXT NOT NULL DEFAULT ''
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_specials_audit_user_created" ON "specials_audit_log" ("user_id", "created_at")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_specials_audit_user_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "specials_audit_log"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "specials_quota"`);
  }
}
