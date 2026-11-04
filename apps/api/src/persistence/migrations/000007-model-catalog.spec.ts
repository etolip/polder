/**
 * Migration 000007 (model catalog of a removed feature): up/down on an empty
 * database, an upgrade of a database that already ran 000001…000006 without
 * data loss, the unique (provider, model_id) index, and parity with the
 * entity-synchronized schema the other specs use.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource, MigrationInterface } from 'typeorm';

import { createInMemoryDataSource } from '../test-utils';

import { Initial0000011700000000000 } from './000001-initial';
import { Specials0000021700000000000 } from './000002-specials';
import { PepperVersioning0000031700000000000 } from './000003-pepper-versioning';
import { ContentFilterBlocks0000041700000000000 } from './000004-content-filter-blocks';
import { MessageInterrupted0000051700000000000 } from './000005-message-interrupted';
import { AccessControl0000061700000000000 } from './000006-access-control';
import { ModelCatalog0000071700000000000 } from './000007-model-catalog';

type MigrationClass = new () => MigrationInterface;

const BEFORE_CATALOG: MigrationClass[] = [
  Initial0000011700000000000,
  Specials0000021700000000000,
  PepperVersioning0000031700000000000,
  ContentFilterBlocks0000041700000000000,
  MessageInterrupted0000051700000000000,
  AccessControl0000061700000000000,
];
const ALL: MigrationClass[] = [...BEFORE_CATALOG, ModelCatalog0000071700000000000];

const CATALOG_TABLES = ['specials_model_tests', 'specials_models'];
const CATALOG_INDEXES = ['idx_specials_model_tests_hash', 'idx_specials_models_key'];

function migrationSource(database: string, migrations: MigrationClass[]): DataSource {
  return new DataSource({
    type: 'better-sqlite3',
    database,
    entities: [],
    migrations,
    synchronize: false,
    logging: false,
  });
}

async function names(ds: DataSource, type: 'table' | 'index'): Promise<string[]> {
  const rows: { name: string }[] = await ds.query(
    `SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    [type],
  );
  return rows.map((r) => r.name);
}

async function columns(ds: DataSource, table: string): Promise<string[]> {
  const rows: { name: string }[] = await ds.query(`PRAGMA table_info("${table}")`);
  return rows.map((r) => r.name).sort();
}

let modelSeq = 0;
function insertModel(ds: DataSource, provider: string, modelId: string): Promise<unknown> {
  modelSeq += 1;
  return ds.query(
    `INSERT INTO "specials_models"
       ("id", "provider", "model_id", "label", "thinking_mode", "max_tokens", "sort_order",
        "created_at", "updated_at", "updated_by")
     VALUES (?, ?, ?, ?, 'adaptive', 8192, ?, 1, 1, 'system')`,
    [`m${modelSeq}`, provider, modelId, `Model ${modelSeq}`, modelSeq],
  );
}

describe('migration 000007 model-catalog', () => {
  describe('on an empty in-memory database', () => {
    let ds: DataSource;

    beforeEach(async () => {
      ds = migrationSource(':memory:', ALL);
      await ds.initialize();
      await ds.runMigrations({ transaction: 'each' });
    });
    afterEach(async () => {
      await ds.destroy();
    });

    it('creates the two tables, their indexes and access_roles.default_model', async () => {
      const tables = await names(ds, 'table');
      for (const t of CATALOG_TABLES) expect(tables).toContain(t);
      const indexes = await names(ds, 'index');
      for (const i of CATALOG_INDEXES) expect(indexes).toContain(i);
      expect(await columns(ds, 'access_roles')).toContain('default_model');
    });

    it('down() drops the two tables but keeps the column; up() again is repeatable', async () => {
      const tablesBefore = await names(ds, 'table');
      await ds.undoLastMigration({ transaction: 'each' });

      const tables = await names(ds, 'table');
      expect(tables).toEqual(tablesBefore.filter((t) => !CATALOG_TABLES.includes(t)));
      const indexes = await names(ds, 'index');
      for (const i of CATALOG_INDEXES) expect(indexes).not.toContain(i);
      // SQLite DROP COLUMN needs a table rebuild; the unused NULL column stays.
      expect(await columns(ds, 'access_roles')).toContain('default_model');

      const applied = await ds.runMigrations({ transaction: 'each' });
      expect(applied.map((m) => m.name)).toEqual(['ModelCatalog0000071700000000000']);
      expect(await names(ds, 'table')).toEqual(expect.arrayContaining(CATALOG_TABLES));
      const roleColumns = await columns(ds, 'access_roles');
      expect(roleColumns.filter((c) => c === 'default_model')).toHaveLength(1);
    });

    it('fills the model defaults: disabled, active, version 1, unverified', async () => {
      await insertModel(ds, 'anthropic', 'claude-sonnet-5-5');
      const [row] = await ds.query(`SELECT * FROM "specials_models"`);
      expect(row).toMatchObject({
        enabled: 0,
        status: 'active',
        version: 1,
        thinking_budget_tokens: null,
        effort: null,
        replaced_by: null,
        verified_at: null,
        verified_hash: null,
        verified_via: null,
      });
    });

    it('the unique index enforces (provider, model_id), also against an archived row', async () => {
      await insertModel(ds, 'anthropic', 'claude-opus-5-5');
      await ds.query(`UPDATE "specials_models" SET "status" = 'archived'`);
      await insertModel(ds, 'openai', 'claude-opus-5-5');
      await expect(insertModel(ds, 'anthropic', 'claude-opus-5-5')).rejects.toThrow(
        /UNIQUE constraint failed/,
      );
    });

    it('rejects a model without its required columns', async () => {
      await expect(
        ds.query(
          `INSERT INTO "specials_models" ("id", "provider", "model_id", "label", "created_at", "updated_at", "updated_by")
           VALUES ('x', 'anthropic', 'claude-x-1', 'X', 1, 1, 'system')`,
        ),
      ).rejects.toThrow(/NOT NULL constraint failed/);
    });

    it('stores many tests per parameter hash', async () => {
      const insert = (id: string, at: number): Promise<unknown> =>
        ds.query(
          `INSERT INTO "specials_model_tests"
             ("id", "params_hash", "provider", "model_id", "result", "latency_ms", "created_at", "actor_sub")
           VALUES (?, 'h1', 'anthropic', 'claude-sonnet-5-5', 'ok', 12, ?, 'admin')`,
          [id, at],
        );
      await insert('t1', 1);
      await insert('t2', 2);
      const [{ n }] = await ds.query(`SELECT COUNT(*) AS n FROM "specials_model_tests"`);
      expect(n).toBe(2);
    });
  });

  describe('on a database that already ran 000001…000006', () => {
    let dir: string;

    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), 'polder-migration-'));
    });
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    it('applies only 000007 and keeps every existing row', async () => {
      const file = join(dir, 'threads.db');

      const old = migrationSource(file, BEFORE_CATALOG);
      await old.initialize();
      await old.runMigrations({ transaction: 'each' });
      await old.query(
        `INSERT INTO "users" ("id", "created_at", "last_seen_at") VALUES ('u1', 1, 2)`,
      );
      await old.query(
        `INSERT INTO "access_roles"
           ("id", "kind", "label", "sources", "features", "models", "created_at", "updated_at", "updated_by")
         VALUES ('r1', 'default', 'Standard', '[]', '{}', '[{"provider":"anthropic","modelId":"claude-sonnet-5-5","limit":5}]', 1, 1, 'system')`,
      );
      await old.query(
        `INSERT INTO "access_model_settings" ("provider", "model_id", "enabled", "updated_at", "updated_by")
         VALUES ('anthropic', 'claude-sonnet-5-5', 0, 1, 'u1')`,
      );
      await old.query(
        `INSERT INTO "specials_model_quota" ("user_id", "provider", "model_id", "period_start_at", "used")
         VALUES ('u1', 'anthropic', 'claude-sonnet-5-5', 100, 3)`,
      );
      await old.destroy();

      const upgraded = migrationSource(file, ALL);
      await upgraded.initialize();
      try {
        const applied = await upgraded.runMigrations({ transaction: 'each' });
        expect(applied.map((m) => m.name)).toEqual(['ModelCatalog0000071700000000000']);

        expect(
          await upgraded.query(
            `SELECT "id", "label", "models", "default_model" FROM "access_roles"`,
          ),
        ).toEqual([
          {
            id: 'r1',
            label: 'Standard',
            models: '[{"provider":"anthropic","modelId":"claude-sonnet-5-5","limit":5}]',
            default_model: null,
          },
        ]);
        expect(
          await upgraded.query(`SELECT "model_id", "enabled" FROM "access_model_settings"`),
        ).toEqual([{ model_id: 'claude-sonnet-5-5', enabled: 0 }]);
        expect(await upgraded.query(`SELECT "used" FROM "specials_model_quota"`)).toEqual([
          { used: 3 },
        ]);
        // The catalog starts empty.
        expect(await upgraded.query(`SELECT * FROM "specials_models"`)).toEqual([]);

        expect(await upgraded.runMigrations({ transaction: 'each' })).toEqual([]);
      } finally {
        await upgraded.destroy();
      }
    });
  });

  describe('parity with the entity-synchronized test schema', () => {
    let migrated: DataSource;
    let synced: DataSource;

    beforeAll(async () => {
      migrated = migrationSource(':memory:', ALL);
      await migrated.initialize();
      await migrated.runMigrations({ transaction: 'each' });
      synced = await createInMemoryDataSource();
    });
    afterAll(async () => {
      await migrated.destroy();
      await synced.destroy();
    });

    // Only access_roles still has an entity: the catalog tables belong to
    // the removed external-model feature and are created by the migration alone.
    it('access_roles has the same columns', async () => {
      expect(await columns(synced, 'access_roles')).toEqual(
        await columns(migrated, 'access_roles'),
      );
    });
  });
});
