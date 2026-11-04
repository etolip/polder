/**
 * Partial-answer marker on `messages`.
 *
 * Adds `interrupted` so an assistant message whose generation stopped early
 * (fusion timeout, stalled model, client disconnect) is stored as partial
 * instead of looking complete on reload. Default 0 keeps every pre-existing
 * row valid: older partial answers were never marked and stay unmarked.
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class MessageInterrupted0000051700000000000 implements MigrationInterface {
  name = 'MessageInterrupted0000051700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "messages" ADD COLUMN "interrupted" INTEGER NOT NULL DEFAULT 0`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // SQLite < 3.35 cannot DROP COLUMN; leaving it in place is harmless
    // (NOT NULL DEFAULT 0), same approach as 000004.
    try {
      await queryRunner.query(`ALTER TABLE "messages" DROP COLUMN "interrupted"`);
    } catch {
      // Skip — column remains, harmless.
    }
  }
}
