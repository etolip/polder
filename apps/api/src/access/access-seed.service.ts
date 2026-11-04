/**
 * AccessSeedService — writes the two system roles at boot when they are
 * missing, so the policy starts out as exactly the pre-RBAC behavior:
 *
 *   - Administrator (admin): all sources ('all') and every feature;
 *   - Standard (default): every configured agent, localChat + documents.
 *
 * Runs on every boot, also with access.enabled false, so an admin can prepare
 * roles before the switch is flipped. Idempotent and in one transaction, one
 * `seed` audit row per inserted role; an existing row is never changed, not
 * even when the configuration changes later. A failure is logged, not fatal: while
 * the flag is off nothing reads these rows, and with the flag on the policy
 * service fails closed (admins excepted).
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AccessRole, AccessRoleKind } from '@polder-ai/shared-types';

import { DATA_SOURCE } from '../persistence/persistence.module';

import { AccessAuditService } from './access-audit.service';
import { AccessPolicyService } from './access-policy.service';
import { ADMIN_ROLE_LABEL, DEFAULT_ROLE_LABEL } from './access-resolver';
import { ACCESS_SETTINGS } from './access.settings';
import type { AccessSettings } from './access.settings';
import { runAccessTransaction } from './access-store';
import { SYSTEM_ACTOR } from './access.types';

/** The seed rows for `settings`. */
export function seedRoles(
  settings: AccessSettings,
  now: number,
): Record<'admin' | 'default', AccessRole> {
  const base = {
    groupName: null,
    description: '',
    enabled: true,
    version: 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: SYSTEM_ACTOR.sub,
  };
  return {
    admin: {
      ...base,
      id: randomUUID(),
      kind: 'admin',
      label: ADMIN_ROLE_LABEL,
      sources: 'all',
      features: { localChat: true, documents: true },
    },
    default: {
      ...base,
      id: randomUUID(),
      kind: 'default',
      label: DEFAULT_ROLE_LABEL,
      sources: [...settings.agents],
      features: { localChat: true, documents: true },
    },
  };
}

@Injectable()
export class AccessSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AccessSeedService.name);

  constructor(
    @Inject(ACCESS_SETTINGS) private readonly settings: AccessSettings,
    @Inject(DATA_SOURCE) private readonly ds: DataSource,
    private readonly policy: AccessPolicyService,
    private readonly audit: AccessAuditService,
  ) {}

  onApplicationBootstrap(): void {
    try {
      this.seed();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error(`access seed failed: ${reason}`);
    }
  }

  /** Inserts the missing system roles; returns which kinds were inserted. */
  seed(now: number = Date.now()): AccessRoleKind[] {
    const inserted = runAccessTransaction(this.ds, (store) => {
      const existing = new Set(store.roles().map((r) => r.kind));
      const rows = seedRoles(this.settings, now);
      const added: AccessRoleKind[] = [];
      for (const kind of ['admin', 'default'] as const) {
        if (existing.has(kind)) continue;
        const role = rows[kind];
        store.insertRole(role);
        this.audit.record(
          store,
          SYSTEM_ACTOR,
          {
            targetType: 'role',
            action: 'seed',
            target: { id: role.id, label: role.label },
            before: null,
            after: role,
          },
          now,
        );
        added.push(kind);
      }
      return added;
    });
    if (inserted.length > 0) {
      this.policy.invalidate();
      this.logger.log(`access: seeded system role(s) ${inserted.join(', ')}`);
    }
    return inserted;
  }
}
