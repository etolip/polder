/**
 * AccessAuditService — the append-only log of policy changes.
 *
 * Writing happens only inside a policy write transaction (`record(store, …)`),
 * so the row commits or rolls back with the change it describes. Reading is
 * the paged, newest-first list of GET /api/access-admin/audit.
 *
 * Rows hold admin identities (sub + preferred_username) and full policy
 * snapshots — never question or answer text, and nothing secret.
 *
 * A database upgraded from an older release may also hold rows with
 * target_type 'model' (the removed external-model catalog). They stay in
 * the table, append-only as ever, but the page leaves them out: their
 * snapshots have no contract any more.
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { ACCESS_AUDIT_PAGE_MAX, ACCESS_AUDIT_PAGE_SIZE } from '@polder-ai/shared-types';
import type {
  AccessAuditEntry,
  AccessAuditPage,
  AccessAuditQuery,
  AccessPolicyData,
  AccessRole,
  AccessRoleRef,
} from '@polder-ai/shared-types';

import { ACCESS_AUDIT_REPOSITORY } from '../persistence/persistence.module';
import { AccessAuditEntity } from '../persistence/entities/access-audit.entity';

import { AccessAdminException } from './access.errors';
import type { AccessStore } from './access-store';
import type { AccessActor } from './access.types';

/** One change to record; the audit contract's union without the bookkeeping. */
export type AccessAuditRecord =
  | {
      targetType: 'role';
      action: 'role.created' | 'role.updated' | 'role.deleted' | 'seed';
      target: AccessRoleRef;
      before: AccessRole | null;
      after: AccessRole | null;
    }
  | {
      targetType: 'import';
      action: 'import.applied';
      before: AccessPolicyData;
      after: AccessPolicyData;
    };

@Injectable()
export class AccessAuditService {
  constructor(
    @Inject(ACCESS_AUDIT_REPOSITORY)
    private readonly rows: Repository<AccessAuditEntity>,
  ) {}

  /** Writes one row inside the caller's transaction; returns its id. */
  record(store: AccessStore, actor: AccessActor, change: AccessAuditRecord, at: number): string {
    const id = randomUUID();
    const target = change.targetType === 'import' ? { id: '', label: '' } : change.target;
    const { before, after } = change;
    store.insertAudit({
      id,
      createdAt: at,
      actorSub: actor.sub,
      actorName: actor.name,
      action: change.action,
      targetType: change.targetType,
      targetId: target.id,
      targetLabel: target.label,
      beforeJson: before === null ? '' : JSON.stringify(before),
      afterJson: after === null ? '' : JSON.stringify(after),
      requestId: actor.requestId,
    });
    return id;
  }

  /**
   * One page, newest first. `cursor` is the previous page's `nextCursor`;
   * `roleId` keeps only rows about that role. Legacy 'model' rows are left
   * out. A malformed cursor or limit is a 400 `invalid` (AccessAdminException).
   */
  async page(query: AccessAuditQuery = {}): Promise<AccessAuditPage> {
    const limit = query.limit ?? ACCESS_AUDIT_PAGE_SIZE;
    if (!Number.isInteger(limit) || limit < 1 || limit > ACCESS_AUDIT_PAGE_MAX) {
      throw AccessAdminException.invalid(
        'limit',
        `limit must be a whole number from 1 to ${ACCESS_AUDIT_PAGE_MAX}.`,
      );
    }

    const qb = this.rows
      .createQueryBuilder('a')
      .where('a.targetType IN (:...types)', { types: ['role', 'import'] })
      .orderBy('a.createdAt', 'DESC')
      .addOrderBy('a.id', 'DESC')
      .limit(limit + 1);
    if (query.cursor !== undefined) {
      const { createdAt, id } = decodeCursor(query.cursor);
      qb.andWhere('(a.createdAt < :createdAt OR (a.createdAt = :createdAt AND a.id < :id))', {
        createdAt,
        id,
      });
    }
    if (query.roleId !== undefined) {
      qb.andWhere('a.targetType = :type AND a.targetId = :roleId', {
        type: 'role',
        roleId: query.roleId,
      });
    }

    const rows = await qb.getMany();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      entries: page.map(toEntry),
      nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
}

function encodeCursor(createdAt: number, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  const bad = (): never => {
    throw AccessAdminException.invalid(
      'cursor',
      'Invalid cursor; start again from the first page.',
    );
  };
  if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > 200) return bad();
  const [at, id, extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = Number(at);
  if (extra !== undefined || !id || !/^\d+$/.test(at ?? '') || !Number.isSafeInteger(createdAt)) {
    return bad();
  }
  return { createdAt, id };
}

function parseSnapshot(text: string): unknown {
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    // An unreadable snapshot must not break the whole log page.
    return null;
  }
}

function toEntry(row: AccessAuditEntity): AccessAuditEntry {
  return {
    id: row.id,
    createdAt: row.createdAt,
    actorSub: row.actorSub,
    actorName: row.actorName,
    targetId: row.targetId,
    targetLabel: row.targetLabel,
    requestId: row.requestId,
    targetType: row.targetType,
    action: row.action,
    before: parseSnapshot(row.beforeJson),
    after: parseSnapshot(row.afterJson),
  } as AccessAuditEntry;
}
