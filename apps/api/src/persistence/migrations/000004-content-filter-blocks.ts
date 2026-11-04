/**
 * Content-filter column on the audit trail of migration 000002 (a removed
 * feature; kept in the chain for existing databases).
 *
 * `blocked_by_filter` told "user disconnected" (cancelled=1) apart from
 * "request was pre-empted by the content filter" (blocked_by_filter=1).
 * Default 0 keeps every pre-existing row valid.
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class ContentFilterBlocks0000041700000000000 implements MigrationInterface {
  name = 'ContentFilterBlocks0000041700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "specials_audit_log" ADD COLUMN "blocked_by_filter" INTEGER NOT NULL DEFAULT 0`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // SQLite < 3.35 cannot DROP COLUMN; newer SQLite supports it. Try the
    // direct path first; on older engines leaving the column in place is
    // safe (NOT NULL DEFAULT 0 won't break anything).
    try {
      await queryRunner.query(`ALTER TABLE "specials_audit_log" DROP COLUMN "blocked_by_filter"`);
    } catch {
      // Skip — column remains, harmless.
    }
  }
}
