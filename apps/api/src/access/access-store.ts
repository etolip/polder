/**
 * Synchronous reads and writes of the access tables through the
 * better-sqlite3 handle underneath TypeORM, plus the row ↔ contract mapping.
 *
 * Why not DataSource.transaction(): TypeORM's better-sqlite3 driver shares
 * ONE query runner for the whole process. An async transaction therefore
 * captures every query other requests run between its awaits — a chat
 * message written meanwhile would be rolled back with a failed policy write
 * — and two overlapping transactions nest as savepoints of each other.
 * better-sqlite3's own transaction() is synchronous: BEGIN … COMMIT finishes
 * within one tick, nothing can interleave, and a throw anywhere in the body
 * rolls all of it back, audit row included.
 *
 * A single API process is assumed.
 */

import type { DataSource } from 'typeorm';
import type {
  AccessRole,
  AccessRoleFeatures,
  AccessRoleKind,
  AgentSource,
} from '@polder-ai/shared-types';

import type { AccessAuditEntity } from '../persistence/entities/access-audit.entity';
import type { AccessRoleEntity } from '../persistence/entities/access-role.entity';

import { normaliseGroup } from './access-resolver';

interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  all(...params: unknown[]): unknown[];
}

/** The part of the better-sqlite3 Database API used here. */
interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  transaction<T>(fn: () => T): () => T;
}

function sqliteHandle(ds: DataSource): SqliteDatabase {
  if (ds.options.type !== 'better-sqlite3') {
    throw new Error(`access: needs the better-sqlite3 driver, got ${ds.options.type}`);
  }
  const db = (ds.driver as unknown as { databaseConnection?: SqliteDatabase }).databaseConnection;
  if (!db || typeof db.prepare !== 'function') {
    throw new Error('access: the database is not initialized');
  }
  return db;
}

/**
 * Runs `body` in one synchronous transaction: committed when it returns,
 * rolled back when it throws (the error is rethrown).
 */
export function runAccessTransaction<T>(ds: DataSource, body: (store: AccessStore) => T): T {
  const db = sqliteHandle(ds);
  return db.transaction(() => body(new AccessStore(db)))();
}

/** Reads outside a transaction; each call is one synchronous statement. */
export function accessReader(ds: DataSource): AccessStore {
  return new AccessStore(sqliteHandle(ds));
}

const ROLE_KINDS: readonly AccessRoleKind[] = ['admin', 'default', 'custom'];

/** The columns of a role row the access module reads (not the legacy `models` / `default_model`). */
type RoleRow = Omit<AccessRoleEntity, 'models' | 'defaultModel'>;

const ROLE_SELECT = `SELECT "id", "kind", "group_name" AS "groupName",
  "group_name_norm" AS "groupNameNorm", "label", "description", "enabled", "sources",
  "features", "version", "created_at" AS "createdAt", "updated_at" AS "updatedAt",
  "updated_by" AS "updatedBy" FROM "access_roles"`;

export class AccessStore {
  constructor(private readonly db: SqliteDatabase) {}

  roles(): AccessRole[] {
    const rows = this.db.prepare(`${ROLE_SELECT} ORDER BY "created_at", "id"`).all();
    return (rows as RoleRow[]).map(roleFromRow);
  }

  role(id: string): AccessRole | null {
    const [row] = this.db.prepare(`${ROLE_SELECT} WHERE "id" = ?`).all(id);
    return row ? roleFromRow(row as RoleRow) : null;
  }

  /** A new row; the legacy `models` column (NOT NULL) gets '[]', `default_model` NULL. */
  insertRole(role: AccessRole): void {
    const r = roleToRow(role);
    this.db
      .prepare(
        `INSERT INTO "access_roles" ("id", "kind", "group_name", "group_name_norm", "label",
           "description", "enabled", "sources", "features", "models", "default_model", "version",
           "created_at", "updated_at", "updated_by")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, ?, ?, ?, ?)`,
      )
      .run(
        r.id,
        r.kind,
        r.groupName,
        r.groupNameNorm,
        r.label,
        r.description,
        r.enabled,
        r.sources,
        r.features,
        r.version,
        r.createdAt,
        r.updatedAt,
        r.updatedBy,
      );
  }

  /**
   * Writes `role` over the row with `expectedVersion`; false when that
   * version is gone. The legacy `models` / `default_model` columns are left
   * as they are.
   */
  updateRole(role: AccessRole, expectedVersion: number): boolean {
    const r = roleToRow(role);
    const { changes } = this.db
      .prepare(
        `UPDATE "access_roles" SET "group_name" = ?, "group_name_norm" = ?, "label" = ?,
           "description" = ?, "enabled" = ?, "sources" = ?, "features" = ?, "version" = ?,
           "updated_at" = ?, "updated_by" = ?
         WHERE "id" = ? AND "version" = ?`,
      )
      .run(
        r.groupName,
        r.groupNameNorm,
        r.label,
        r.description,
        r.enabled,
        r.sources,
        r.features,
        r.version,
        r.updatedAt,
        r.updatedBy,
        r.id,
        expectedVersion,
      );
    return changes === 1;
  }

  deleteRole(id: string): boolean {
    return this.db.prepare(`DELETE FROM "access_roles" WHERE "id" = ?`).run(id).changes === 1;
  }

  insertAudit(row: AccessAuditEntity): void {
    this.db
      .prepare(
        `INSERT INTO "access_audit_log" ("id", "created_at", "actor_sub", "actor_name", "action",
           "target_type", "target_id", "target_label", "before_json", "after_json", "request_id")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.createdAt,
        row.actorSub,
        row.actorName,
        row.action,
        row.targetType,
        row.targetId,
        row.targetLabel,
        row.beforeJson,
        row.afterJson,
        row.requestId,
      );
  }
}

/* ---- row mapping ------------------------------------------------------ */

function corrupt(id: string, column: string): Error {
  return new Error(`access_roles row ${id}: column ${column} is corrupt`);
}

function parseColumn(id: string, column: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw corrupt(id, column);
  }
}

/**
 * A stored row as the AccessRole contract. A row that does not parse is an
 * error, never a guess: the caller then refuses everyone but the admin
 * (fail closed).
 */
export function roleFromRow(row: RoleRow): AccessRole {
  if (!ROLE_KINDS.includes(row.kind)) throw corrupt(row.id, 'kind');

  const sources = parseColumn(row.id, 'sources', row.sources);
  if (
    sources !== 'all' &&
    !(Array.isArray(sources) && sources.every((s) => typeof s === 'string'))
  ) {
    throw corrupt(row.id, 'sources');
  }

  const f = parseColumn(row.id, 'features', row.features);
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw corrupt(row.id, 'features');
  // Only the known flags; a row from an older release may carry more.
  const flags = f as Record<string, unknown>;
  const features: AccessRoleFeatures = {
    localChat: flags['localChat'] === true,
    documents: flags['documents'] === true,
  };

  return {
    id: row.id,
    kind: row.kind,
    groupName: row.kind === 'custom' ? row.groupName : null,
    label: row.label,
    description: row.description,
    // System roles are always enabled, whatever the column says.
    enabled: row.kind !== 'custom' || row.enabled === 1,
    sources: sources as AgentSource[] | 'all',
    features,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

export function roleToRow(role: AccessRole): RoleRow {
  const groupName = role.kind === 'custom' ? role.groupName : null;
  return {
    id: role.id,
    kind: role.kind,
    groupName,
    groupNameNorm: groupName === null ? null : normaliseGroup(groupName),
    label: role.label,
    description: role.description,
    enabled: role.kind !== 'custom' || role.enabled ? 1 : 0,
    sources: JSON.stringify(role.sources),
    features: JSON.stringify({
      localChat: role.features.localChat,
      documents: role.features.documents,
    }),
    version: role.version,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
    updatedBy: role.updatedBy,
  };
}
