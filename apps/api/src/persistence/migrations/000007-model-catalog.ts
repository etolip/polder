/**
 * Model catalog of a removed feature (hosted models). Nothing reads these
 * tables any more; the migration stays in the chain so existing databases
 * upgrade unchanged and a fresh install gets the same schema.
 *
 *   - specials_models: the model catalog, one row per (provider, model_id),
 *     archived rows included.
 *   - specials_model_tests: one row per model test.
 *   - access_roles.default_model: JSON {provider, modelId} or NULL, the model
 *     a role preselected. The entity keeps the column; it is never read.
 *
 * Purely additive.
 *
 * `down()` drops the two tables; the column stays (SQLite needs a table
 * rebuild for DROP COLUMN, and an unused NULL column is harmless). `up()`
 * therefore adds the column only when it is missing, so up → down → up works.
 */

import { MigrationInterface, QueryRunner } from 'typeorm';

export class ModelCatalog0000071700000000000 implements MigrationInterface {
  name = 'ModelCatalog0000071700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "specials_models" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "provider" TEXT NOT NULL,
        "model_id" TEXT NOT NULL,
        "label" TEXT NOT NULL,
        "thinking_mode" TEXT NOT NULL,
        "thinking_budget_tokens" INTEGER,
        "effort" TEXT,
        "max_tokens" INTEGER NOT NULL,
        "enabled" INTEGER NOT NULL DEFAULT 0,
        "status" TEXT NOT NULL DEFAULT 'active',
        "sort_order" INTEGER NOT NULL,
        "replaced_by" TEXT,
        "verified_at" INTEGER,
        "verified_hash" TEXT,
        "verified_via" TEXT,
        "version" INTEGER NOT NULL DEFAULT 1,
        "created_at" INTEGER NOT NULL,
        "updated_at" INTEGER NOT NULL,
        "updated_by" TEXT NOT NULL
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "idx_specials_models_key" ON "specials_models" ("provider", "model_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "specials_model_tests" (
        "id" TEXT PRIMARY KEY NOT NULL,
        "params_hash" TEXT NOT NULL,
        "provider" TEXT NOT NULL,
        "model_id" TEXT NOT NULL,
        "result" TEXT NOT NULL,
        "latency_ms" INTEGER NOT NULL,
        "created_at" INTEGER NOT NULL,
        "actor_sub" TEXT NOT NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_specials_model_tests_hash" ON "specials_model_tests" ("params_hash", "created_at")`,
    );

    const roleColumns: { name: string }[] = await queryRunner.query(
      `PRAGMA table_info("access_roles")`,
    );
    if (!roleColumns.some((c) => c.name === 'default_model')) {
      await queryRunner.query(`ALTER TABLE "access_roles" ADD COLUMN "default_model" TEXT`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_specials_model_tests_hash"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "specials_model_tests"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_specials_models_key"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "specials_models"`);
  }
}
