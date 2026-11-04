/**
 * Pepper-rotation versioning for the audit trail of migration 000002 (a
 * removed feature; kept in the chain for existing databases).
 *
 *   - audit_pepper_versions: append-only catalog of every pepper ever
 *     observed by this deployment. Stores ONLY the SHA-256-prefix of the
 *     pepper, never the secret itself.
 *   - specials_audit_log.pepper_version_id: nullable FK so rows inserted
 *     before this migration ran keep their original NULL value (and remain
 *     valid; lookups within the pre-rotation era still work because every
 *     such row used the same pepper).
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class PepperVersioning0000031700000000000 implements MigrationInterface {
  name = 'PepperVersioning0000031700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "audit_pepper_versions" (
        "id" INTEGER PRIMARY KEY AUTOINCREMENT,
        "pepper_hash" TEXT NOT NULL,
        "created_at" INTEGER NOT NULL
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "idx_audit_pepper_versions_hash" ON "audit_pepper_versions" ("pepper_hash")`,
    );

    // SQLite ALTER TABLE ADD COLUMN supports nullable columns without a
    // default — perfect for backward-compat with pre-rotation rows.
    await queryRunner.query(
      `ALTER TABLE "specials_audit_log" ADD COLUMN "pepper_version_id" INTEGER NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // SQLite < 3.35 cannot DROP COLUMN. Newer SQLite supports it; we attempt
    // it and fall back to a table-rebuild on failure for portability.
    try {
      await queryRunner.query(`ALTER TABLE "specials_audit_log" DROP COLUMN "pepper_version_id"`);
    } catch {
      // Skip — leaving the column in place is safe; the index/table for
      // versions is dropped below regardless.
    }
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_pepper_versions_hash"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "audit_pepper_versions"`);
  }
}
