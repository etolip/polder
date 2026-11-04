/**
 * Export and import of the whole policy (contract AccessImportRequest).
 *
 * Pure. `planImport` validates an import against the stored policy and
 * works out what would change; AccessPolicyService shows that plan for a dry
 * run and applies its `writes` inside one transaction otherwise, recomputing
 * the plan inside that transaction so the diff and the write never disagree.
 *
 * An import REPLACES the policy: system roles match on kind, custom roles on
 * group name (case-insensitive) — a match is updated in place, a new one is
 * created, a stored custom role missing from the import is deleted.
 */

import { ACCESS_MAX_CUSTOM_ROLES } from '@polder-ai/shared-types';
import type {
  AccessExportRole,
  AccessImportRoleChange,
  AccessPolicyData,
  AccessRole,
  AccessRoleKind,
  AccessRoleNotice,
} from '@polder-ai/shared-types';

import { AccessAdminException } from './access.errors';
import { normaliseGroup } from './access-resolver';
import { checkRoleWrite, roleNotices } from './access-role.rules';
import type { RoleRulesContext } from './access-role.rules';

export type ImportRulesContext = Pick<
  RoleRulesContext,
  'agents' | 'roleGroupPrefixes' | 'requiredGroup' | 'adminGroup'
>;

export interface ImportContext {
  stored: readonly AccessRole[];
  rules: ImportRulesContext;
}

export interface ImportPlan {
  /** Only roles that change. */
  roles: AccessImportRoleChange[];
  unchangedRoles: number;
  notices: AccessRoleNotice[];
  /** True when anything at all changes; otherwise an apply writes nothing. */
  changed: boolean;
  /** What an apply writes. */
  writes: {
    create: AccessExportRole[];
    update: { id: string; version: number; next: AccessExportRole }[];
    remove: string[];
  };
  /** Audit snapshots of the whole policy. */
  before: AccessPolicyData;
  after: AccessPolicyData;
}

const ROLE_KINDS: readonly AccessRoleKind[] = ['admin', 'default', 'custom'];

export function exportRole(role: AccessRole | AccessExportRole): AccessExportRole {
  return {
    kind: role.kind,
    groupName: role.kind === 'custom' ? role.groupName : null,
    label: role.label,
    description: role.description,
    enabled: role.enabled,
    sources: role.sources === 'all' ? 'all' : [...role.sources],
    features: {
      localChat: role.features.localChat,
      documents: role.features.documents,
    },
  };
}

const KIND_ORDER: Readonly<Record<AccessRoleKind, number>> = { admin: 0, default: 1, custom: 2 };

/** Export order: admin, default, then custom roles by group name (case-insensitive). */
export function compareExportRoles(a: AccessExportRole, b: AccessExportRole): number {
  return (
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    (a.groupName ?? '').localeCompare(b.groupName ?? '', 'en', { sensitivity: 'base' }) ||
    (a.groupName ?? '').localeCompare(b.groupName ?? '')
  );
}

/** The whole policy in export form: roles in export order. */
export function policyData(roles: readonly (AccessRole | AccessExportRole)[]): AccessPolicyData {
  return { roles: roles.map(exportRole).sort(compareExportRoles) };
}

function sameRole(a: AccessExportRole, b: AccessExportRole): boolean {
  return JSON.stringify(exportRole(a)) === JSON.stringify(exportRole(b));
}

/** Validates `data` against the stored policy and works out the changes. Throws AccessAdminException. */
export function planImport(data: AccessPolicyData, ctx: ImportContext): ImportPlan {
  if (!data || typeof data !== 'object' || !Array.isArray(data.roles)) {
    throw AccessAdminException.invalid('roles', 'The import contains no list of roles.');
  }

  data.roles.forEach((r, i) => {
    if (!r || typeof r !== 'object' || !ROLE_KINDS.includes(r.kind)) {
      throw AccessAdminException.invalid(`roles[${i}].kind`, 'Unknown kind of role.');
    }
  });
  const count = (kind: AccessRoleKind): number => data.roles.filter((r) => r.kind === kind).length;
  if (count('admin') !== 1 || count('default') !== 1) {
    throw AccessAdminException.invalid(
      'roles',
      'An import contains exactly one Administrator and exactly one Standard role.',
    );
  }
  if (count('custom') > ACCESS_MAX_CUSTOM_ROLES) {
    throw AccessAdminException.tooManyRoles(ACCESS_MAX_CUSTOM_ROLES);
  }

  const storedAdmin = ctx.stored.find((r) => r.kind === 'admin') ?? null;
  const storedDefault = ctx.stored.find((r) => r.kind === 'default') ?? null;
  const storedCustom = new Map<string, AccessRole>();
  for (const r of ctx.stored) {
    if (r.kind === 'custom' && r.groupName !== null) {
      storedCustom.set(normaliseGroup(r.groupName), r);
    }
  }

  // ---- roles: validate each against the imported set, then diff --------
  const matched: { stored: AccessRole | null; after: AccessExportRole }[] = data.roles.map(
    (role, i) => {
      const stored =
        role.kind === 'admin'
          ? storedAdmin
          : role.kind === 'default'
            ? storedDefault
            : typeof role.groupName === 'string'
              ? (storedCustom.get(normaliseGroup(role.groupName)) ?? null)
              : null;
      const clean = checkRoleWrite(role, {
        ...ctx.rules,
        kind: role.kind,
        stored: stored ? exportRole(stored) : null,
        others: data.roles.filter((_, j) => j !== i),
        fieldPrefix: `roles[${i}].`,
      });
      return { stored, after: { kind: role.kind, ...clean } };
    },
  );

  const roles: AccessImportRoleChange[] = [];
  const writes: ImportPlan['writes'] = { create: [], update: [], remove: [] };
  let unchangedRoles = 0;
  for (const { stored, after } of matched) {
    if (!stored) {
      roles.push({ change: 'create', kind: after.kind, label: after.label, before: null, after });
      writes.create.push(after);
      continue;
    }
    const before = exportRole(stored);
    if (sameRole(before, after)) {
      unchangedRoles += 1;
      continue;
    }
    roles.push({ change: 'update', kind: after.kind, label: after.label, before, after });
    writes.update.push({ id: stored.id, version: stored.version, next: after });
  }
  const kept = new Set(matched.map((m) => m.stored?.id).filter((id): id is string => !!id));
  for (const r of ctx.stored) {
    if (r.kind === 'custom' && !kept.has(r.id)) {
      roles.push({
        change: 'delete',
        kind: 'custom',
        label: r.label,
        before: exportRole(r),
        after: null,
      });
      writes.remove.push(r.id);
    }
  }

  const notices = matched.flatMap(({ stored, after }) => roleNotices(stored, after, after.label));

  return {
    roles,
    unchangedRoles,
    notices,
    changed: roles.length > 0,
    writes,
    before: policyData(ctx.stored),
    after: policyData(matched.map((m) => m.after)),
  };
}
