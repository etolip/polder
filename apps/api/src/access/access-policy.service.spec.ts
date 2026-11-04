/**
 * AccessPolicyService on an in-memory database: per-request resolution with
 * the flag on and off, the asserts and their 403 bodies, break-glass when the
 * database fails, cache invalidation, the login helpers, and the mutation
 * primitives with their audit rows (same transaction, rolled back together).
 */

import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { AccessDeniedBody, AccessRole } from '@polder-ai/shared-types';

import { AccessAuditService } from './access-audit.service';
import { AccessAdminException, AccessDeniedException } from './access.errors';
import { runAccessTransaction } from './access-store';
import {
  ACTOR,
  ADMIN_GROUP,
  REQUIRED_GROUP,
  accessHarness,
  auditRows,
  customRole,
  requestAs,
  testSettings,
} from './access.test-utils';
import type { AccessHarness } from './access.test-utils';

function denial(fn: () => unknown): AccessDeniedBody {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AccessDeniedException);
    const e = err as AccessDeniedException;
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse()).toEqual(e.body);
    return e.body;
  }
  throw new Error('expected an AccessDeniedException');
}

async function adminError(p: Promise<unknown>): Promise<AccessAdminException> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AccessAdminException);
    return err as AccessAdminException;
  }
  throw new Error('expected an AccessAdminException');
}

describe('AccessPolicyService', () => {
  let h: AccessHarness;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(async () => {
    h = await accessHarness();
  });
  afterEach(async () => {
    if (h.ds.isInitialized) await h.ds.destroy();
  });

  const finance = () => h.policy.createRole(customRole(), ACTOR);

  describe('forRequest', () => {
    it('flag off: legacy full access for everyone, without touching the database', async () => {
      const off = await accessHarness(testSettings({ access: { enabled: false } }), {
        seeded: false,
      });
      await off.ds.destroy(); // any database read would now throw
      const a = await off.policy.forRequest(requestAs([]));
      const b = await off.policy.forRequest(requestAs(undefined));
      expect(a).toBe(off.policy.legacyFullAccess);
      expect(b).toBe(a);
      expect(Object.isFrozen(a) && Object.isFrozen(a.sources)).toBe(true);
      expect(a).toMatchObject({
        basis: 'default',
        sources: ['confluence', 'jira', 'filesystem'],
        features: { localChat: true, documents: true },
      });
    });

    it('flag off: every assert is a no-op', async () => {
      const off = await accessHarness(testSettings({ access: { enabled: false } }), {
        seeded: false,
      });
      const access = await off.policy.forRequest(requestAs(['nobody']));
      for (const f of ['localChat', 'documents'] as const) {
        expect(() => off.policy.assertFeature(access, f)).not.toThrow();
      }
      expect(off.policy.resolveSources(access)).toEqual(access.sources);
      expect(off.policy.resolveSources(access, ['filesystem'])).toEqual(['filesystem']);
      expect(() => off.policy.assertSource(access, 'confluence')).not.toThrow();
      await off.ds.destroy();
    });

    it('flag on: resolves the session groups and memoizes on req.access', async () => {
      await finance();
      const req = requestAs(['team_finance', REQUIRED_GROUP]);
      const access = await h.policy.forRequest(req);
      expect(access).toMatchObject({ basis: 'role', sources: ['filesystem'] });
      expect((req as unknown as { access: unknown }).access).toBe(access);

      // Memoised for the rest of the request, even across a policy write.
      h.policy.invalidate();
      expect(await h.policy.forRequest(req)).toBe(access);
    });

    it('flag on: requiredGroup only → the seeded default role (the pre-RBAC behavior)', async () => {
      const access = await h.policy.forRequest(requestAs([REQUIRED_GROUP]));
      expect(access).toMatchObject({
        basis: 'default',
        roles: [{ label: 'Standard' }],
        sources: ['confluence', 'jira', 'filesystem'],
        features: { localChat: true, documents: true },
      });
    });

    it('flag on: no session behind Keycloak → basis none', async () => {
      expect((await h.policy.forRequest(requestAs(undefined))).basis).toBe('none');
    });

    it('flag on, Keycloak off: everyone is default', async () => {
      const kc = await accessHarness(
        testSettings({ keycloakEnabled: false, requiredGroup: null, adminGroup: null }),
      );
      expect((await kc.policy.forRequest(requestAs(undefined))).basis).toBe('default');
      await kc.ds.destroy();
    });

    it('documents without local chat is unavailable, with its own 403 text', async () => {
      await h.policy.createRole(
        customRole({
          groupName: 'Team_Docs',
          label: 'Documents only',
          sources: [],
          features: { localChat: false, documents: true },
        }),
        ACTOR,
      );
      const access = await h.policy.forRequest(requestAs(['Team_Docs']));
      expect(access.features.documents).toBe(false);
      expect(access.unavailable).toEqual([{ feature: 'documents', reason: 'no_chat' }]);
      const body = denial(() => h.policy.assertFeature(access, 'documents'));
      expect(body).toMatchObject({ code: 'feature_not_granted', feature: 'documents' });
      expect(body.message).toBe(
        'Document analysis is not available to you right now: it also requires access to local questions.',
      );
    });

    describe('break-glass when the database fails', () => {
      it('admins are resolved from config; everyone else gets a 503', async () => {
        await h.ds.destroy();
        const admin = await h.policy.forRequest(requestAs([ADMIN_GROUP]));
        expect(admin).toMatchObject({
          basis: 'admin',
          sources: ['confluence', 'jira', 'filesystem'],
          features: { localChat: true, documents: true },
        });
        await expect(h.policy.forRequest(requestAs([REQUIRED_GROUP]))).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
      });
    });
  });

  describe('asserts', () => {
    it('assertFeature: 403 feature_not_granted naming only the feature', async () => {
      await finance();
      const req = requestAs(['Team_Finance'], {
        sub: 'u-42',
        url: '/api/documents/extract?q=secret',
      });
      const access = await h.policy.forRequest(req);
      expect(() => h.policy.assertFeature(access, 'localChat', req)).not.toThrow();
      const body = denial(() => h.policy.assertFeature(access, 'documents', req));
      expect(body).toEqual({
        statusCode: 403,
        code: 'feature_not_granted',
        message: 'Your role does not grant access to document analysis.',
        feature: 'documents',
      });
      expect(Logger.prototype.warn).toHaveBeenLastCalledWith(
        'access denied: sub=u-42 route=POST /api/documents/extract code=feature_not_granted feature=documents',
      );
    });

    it('every assert refuses basis none with no_access_role', async () => {
      const access = await h.policy.forRequest(requestAs(['nobody']));
      expect(denial(() => h.policy.assertFeature(access, 'localChat')).code).toBe('no_access_role');
      expect(denial(() => h.policy.resolveSources(access)).code).toBe('no_access_role');
      expect(denial(() => h.policy.assertSource(access, 'jira')).code).toBe('no_access_role');
    });

    it('resolveSources: omitted → the granted set; explicit → checked and deduplicated', async () => {
      await finance();
      const access = await h.policy.forRequest(requestAs(['Team_Finance', REQUIRED_GROUP]));
      expect(h.policy.resolveSources(access)).toEqual(['filesystem']);
      expect(h.policy.resolveSources(access, null)).toEqual(['filesystem']);
      expect(h.policy.resolveSources(access, ['filesystem', 'filesystem'])).toEqual(['filesystem']);
      expect(denial(() => h.policy.resolveSources(access, ['filesystem', 'jira']))).toEqual({
        statusCode: 403,
        code: 'source_not_granted',
        message: 'Your role does not grant access to the source Jira.',
        source: 'jira',
      });
      // The returned list is a copy: mutating it cannot leak into the memo.
      h.policy.resolveSources(access).push('jira');
      expect(access.sources).toEqual(['filesystem']);
    });

    it('assertSource guards media', async () => {
      await finance();
      const access = await h.policy.forRequest(requestAs(['Team_Finance']));
      expect(() => h.policy.assertSource(access, 'filesystem')).not.toThrow();
      expect(denial(() => h.policy.assertSource(access, 'confluence')).source).toBe('confluence');
    });
  });

  describe('cache invalidation', () => {
    it('every write applies from the next request on and bumps policyVersion', async () => {
      const groups = ['Team_Finance'];
      expect((await h.policy.forGroups(groups)).basis).toBe('none');
      const v0 = h.policy.policyVersion;

      const { role } = await finance();
      expect(h.policy.policyVersion).toBe(v0 + 1);
      expect((await h.policy.forGroups(groups)).sources).toEqual(['filesystem']);

      await h.policy.updateRole(
        role.id,
        { ...customRole({ sources: ['filesystem', 'jira'] }), version: role.version },
        ACTOR,
      );
      expect((await h.policy.forGroups(groups)).sources).toEqual(['jira', 'filesystem']);

      await h.policy.deleteRole(role.id, ACTOR);
      expect((await h.policy.forGroups(groups)).basis).toBe('none');
      expect(h.policy.policyVersion).toBe(v0 + 3);
    });

    it('serves the cached policy until invalidated', async () => {
      await finance();
      const groups = ['Team_Finance'];
      expect((await h.policy.forGroups(groups)).basis).toBe('role');
      // A change behind the service's back is invisible until the cache drops.
      await h.ds.query(`UPDATE "access_roles" SET "enabled" = 0 WHERE "kind" = 'custom'`);
      expect((await h.policy.forGroups(groups)).basis).toBe('role');
      h.policy.invalidate();
      expect((await h.policy.forGroups(groups)).basis).toBe('none');
    });
  });

  describe('login helpers', () => {
    it('admit, flag off: exactly the pre-RBAC requiredGroup check', async () => {
      const off = await accessHarness(testSettings({ access: { enabled: false } }));
      expect(await off.policy.admit([REQUIRED_GROUP])).toBe('required_group');
      expect(await off.policy.admit([REQUIRED_GROUP.toLowerCase()])).toBeNull();
      expect(await off.policy.admit([ADMIN_GROUP])).toBeNull();
      await off.ds.destroy();
    });

    it('admit, flag on: admin, required, then an active role', async () => {
      const { role } = await finance();
      expect(await h.policy.admit([ADMIN_GROUP])).toBe('admin_group');
      expect(await h.policy.admit(['polder_users'])).toBe('required_group');
      expect(await h.policy.admit(['TEAM_FINANCE'])).toBe('role');
      await h.policy.updateRole(role.id, { ...customRole({ enabled: false }), version: 1 }, ACTOR);
      expect(await h.policy.admit(['Team_Finance'])).toBeNull();
    });

    it('admit: admin and required need no database; the role check fails closed', async () => {
      await h.ds.destroy();
      expect(await h.policy.admit([ADMIN_GROUP])).toBe('admin_group');
      expect(await h.policy.admit([REQUIRED_GROUP])).toBe('required_group');
      await expect(h.policy.admit(['Team_Finance'])).rejects.toThrow();
    });

    it('boundGroupNames: system groups, plus every custom role group while enabled', async () => {
      await finance();
      const { role } = await h.policy.createRole(
        customRole({ groupName: 'Team_Old', label: 'Old', enabled: false }),
        ACTOR,
      );
      expect(role.enabled).toBe(false);
      expect(await h.policy.boundGroupNames()).toEqual([
        REQUIRED_GROUP,
        ADMIN_GROUP,
        'Team_Finance',
        'Team_Old',
      ]);

      const narrowed = await accessHarness(
        testSettings({ access: { roleGroupPrefixes: ['Polder_'] } }),
        {
          ds: h.ds,
          seeded: false,
        },
      );
      expect(await narrowed.policy.boundGroupNames()).toEqual([REQUIRED_GROUP, ADMIN_GROUP]);

      const off = await accessHarness(testSettings({ access: { enabled: false } }), {
        ds: h.ds,
        seeded: false,
      });
      expect(await off.policy.boundGroupNames()).toEqual([REQUIRED_GROUP, ADMIN_GROUP]);
    });
  });

  describe('role mutations', () => {
    it('createRole writes the role and its audit row, and asks for a new login', async () => {
      const res = await h.policy.createRole(
        customRole({ groupName: '  Team_Finance ', label: ' Finance ' }),
        { ...ACTOR, requestId: 'req-create' },
        5_000,
      );
      expect(res.role).toMatchObject({
        kind: 'custom',
        groupName: 'Team_Finance',
        label: 'Finance',
        version: 1,
        createdAt: 5_000,
        updatedBy: ACTOR.sub,
      });
      expect(res.notices).toEqual([{ code: 'relogin_required' }]);
      const [, , created] = await auditRows(h.ds);
      expect(created).toMatchObject({
        action: 'role.created',
        targetType: 'role',
        targetId: res.role.id,
        targetLabel: 'Finance',
        actorSub: ACTOR.sub,
        actorName: ACTOR.name,
        requestId: 'req-create',
        beforeJson: '',
      });
      expect(JSON.parse(created!.afterJson)).toEqual(res.role);
    });

    it('a rejected write stores nothing, audit included', async () => {
      const before = (await auditRows(h.ds)).length;
      const err = await adminError(
        h.policy.createRole(customRole({ groupName: 'G_Other' }), ACTOR),
      );
      expect(err.body).toMatchObject({ statusCode: 400, code: 'invalid', field: 'groupName' });
      expect((await h.policy.listRoles()).length).toBe(2);
      expect((await auditRows(h.ds)).length).toBe(before);
    });

    it('createRole: a group or label already in use is 409 duplicate', async () => {
      await finance();
      const group = await adminError(
        h.policy.createRole(customRole({ groupName: 'team_finance', label: 'Other' }), ACTOR),
      );
      expect(group.body).toMatchObject({ statusCode: 409, code: 'duplicate', field: 'groupName' });
      const label = await adminError(
        h.policy.createRole(customRole({ groupName: 'Team_Other', label: 'standard' }), ACTOR),
      );
      expect(label.body).toMatchObject({ statusCode: 409, code: 'duplicate', field: 'label' });
    });

    it('createRole refuses a version and more than 100 custom roles', async () => {
      const v = await adminError(h.policy.createRole({ ...customRole(), version: 1 }, ACTOR));
      expect(v.body).toMatchObject({ code: 'invalid', field: 'version' });

      for (let i = 0; i < 100; i += 1) {
        await h.policy.createRole(
          customRole({ groupName: `Team_G${i}`, label: `Role ${i}` }),
          ACTOR,
        );
      }
      const many = await adminError(
        h.policy.createRole(customRole({ groupName: 'Team_Last', label: 'Last' }), ACTOR),
      );
      expect(many.body).toMatchObject({ statusCode: 400, code: 'too_many_roles' });
    });

    it('updateRole: optimistic concurrency on version', async () => {
      const { role } = await finance();
      const first = await h.policy.updateRole(
        role.id,
        { ...customRole({ description: 'New' }), version: 1 },
        ACTOR,
      );
      expect(first.role).toMatchObject({ version: 2, description: 'New' });
      expect(first.notices).toEqual([]);

      const stale = await adminError(
        h.policy.updateRole(role.id, { ...customRole({ description: 'Old' }), version: 1 }, ACTOR),
      );
      expect(stale.body).toMatchObject({ statusCode: 409, code: 'version_conflict' });
      expect((await h.policy.getRole(role.id)).description).toBe('New');

      const missing = await adminError(h.policy.updateRole(role.id, customRole(), ACTOR));
      expect(missing.body).toMatchObject({ code: 'invalid', field: 'version' });
      const unknown = await adminError(
        h.policy.updateRole('nope', { ...customRole(), version: 1 }, ACTOR),
      );
      expect(unknown.body).toMatchObject({ statusCode: 404, code: 'not_found' });
    });

    it('updateRole: a new group binding needs a new login; before/after are audited', async () => {
      const { role } = await finance();
      const res = await h.policy.updateRole(
        role.id,
        { ...customRole({ groupName: 'Team_Finance_Leads' }), version: 1 },
        ACTOR,
      );
      expect(res.notices).toEqual([{ code: 'relogin_required' }]);
      const last = (await auditRows(h.ds)).at(-1)!;
      expect(last.action).toBe('role.updated');
      expect(JSON.parse(last.beforeJson)).toMatchObject({ groupName: 'Team_Finance', version: 1 });
      expect(JSON.parse(last.afterJson)).toMatchObject({
        groupName: 'Team_Finance_Leads',
        version: 2,
      });
    });

    it('the admin role: nothing can change; writing it back unchanged bumps only the version', async () => {
      const admin = (await h.policy.listRoles())[0] as AccessRole;
      expect(admin.kind).toBe('admin');
      const body = {
        groupName: null,
        label: admin.label,
        description: admin.description,
        enabled: true,
        sources: 'all' as const,
        features: admin.features,
        version: admin.version,
      };
      const res = await h.policy.updateRole(admin.id, body, ACTOR);
      expect(res.role).toEqual({
        ...admin,
        version: 2,
        updatedAt: expect.any(Number),
        updatedBy: ACTOR.sub,
      });

      for (const change of [
        { label: 'Baas' },
        { sources: ['jira'] },
        { features: { ...admin.features, documents: false } },
        { enabled: false },
      ]) {
        const err = await adminError(
          h.policy.updateRole(admin.id, { ...body, ...change, version: 2 } as never, ACTOR),
        );
        expect(err.body).toMatchObject({ statusCode: 400, code: 'immutable' });
      }
    });

    it('the default role: editable except its binding and enabled', async () => {
      const def = (await h.policy.listRoles())[1] as AccessRole;
      expect(def.kind).toBe('default');
      const body = {
        groupName: null,
        label: 'Everyone',
        description: 'Members of Polder_Users without another role',
        enabled: true,
        sources: ['filesystem' as const],
        features: { localChat: true, documents: false },
        version: def.version,
      };
      const res = await h.policy.updateRole(def.id, body, ACTOR);
      expect(res.role).toMatchObject({ label: 'Everyone', sources: ['filesystem'], version: 2 });
      expect((await h.policy.forGroups([REQUIRED_GROUP])).features.documents).toBe(false);

      const bind = await adminError(
        h.policy.updateRole(def.id, { ...body, groupName: 'Team_X', version: 2 }, ACTOR),
      );
      expect(bind.body).toMatchObject({ code: 'immutable', field: 'groupName' });
      const off = await adminError(
        h.policy.updateRole(def.id, { ...body, enabled: false, version: 2 }, ACTOR),
      );
      expect(off.body).toMatchObject({ code: 'immutable', field: 'enabled' });
    });

    it('deleteRole: custom only, audited', async () => {
      const { role } = await finance();
      await h.policy.deleteRole(role.id, ACTOR);
      expect((await h.policy.listRoles()).map((r) => r.kind)).toEqual(['admin', 'default']);
      const last = (await auditRows(h.ds)).at(-1)!;
      expect(last).toMatchObject({ action: 'role.deleted', targetId: role.id, afterJson: '' });
      expect(JSON.parse(last.beforeJson).id).toBe(role.id);

      for (const system of (await h.policy.listRoles()).map((r) => r.id)) {
        const err = await adminError(h.policy.deleteRole(system, ACTOR));
        expect(err.body).toMatchObject({ statusCode: 400, code: 'system_role' });
      }
      const gone = await adminError(h.policy.deleteRole(role.id, ACTOR));
      expect(gone.body.code).toBe('not_found');
    });

    it('listRoles: admin, default, then custom by label; copies, not the cache', async () => {
      await h.policy.createRole(customRole({ groupName: 'Team_Z', label: 'zeta' }), ACTOR);
      await h.policy.createRole(customRole({ groupName: 'Team_A', label: 'Alpha' }), ACTOR);
      const roles = await h.policy.listRoles();
      expect(roles.map((r) => r.label)).toEqual(['Administrator', 'Standard', 'Alpha', 'zeta']);
      roles[0]!.label = 'changed';
      expect((await h.policy.listRoles())[0]!.label).toBe('Administrator');
    });
  });

  describe('transactions', () => {
    it('an audit row is rolled back with its transaction', async () => {
      const before = (await auditRows(h.ds)).length;
      expect(() =>
        runAccessTransaction(h.ds, (store) => {
          h.audit.record(
            store,
            ACTOR,
            {
              targetType: 'role',
              action: 'role.deleted',
              target: { id: 'r-x', label: 'x' },
              before: null,
              after: null,
            },
            1,
          );
          throw new Error('boom after the audit row');
        }),
      ).toThrow('boom after the audit row');
      expect((await auditRows(h.ds)).length).toBe(before);
    });

    it('a failing audit write rolls the role change back', async () => {
      const { role } = await finance();
      const spy = jest.spyOn(AccessAuditService.prototype, 'record').mockImplementationOnce(() => {
        throw new Error('disk full');
      });
      await expect(
        h.policy.updateRole(role.id, { ...customRole({ label: 'Anders' }), version: 1 }, ACTOR),
      ).rejects.toThrow('disk full');
      spy.mockRestore();
      h.policy.invalidate();
      expect(await h.policy.getRole(role.id)).toMatchObject({ label: 'Finance', version: 1 });
    });
  });

  describe('preview', () => {
    it('uses the enforcement resolver, with admission and provenance', async () => {
      const { role } = await finance();
      const res = await h.policy.preview({
        roleIds: [role.id],
        groups: ['Team_Typo'],
        inRequiredGroup: true,
      });
      expect(res.admitted).toBe(true);
      expect(res.admittedVia).toBe('required_group');
      expect(res.access).toEqual(await h.policy.forGroups(['Team_Finance', REQUIRED_GROUP]));
      expect(res.provenance.sources).toEqual([
        { source: 'filesystem', grantedBy: [{ id: role.id, label: 'Finance' }] },
      ]);
      expect(res.unmatchedGroups).toEqual(['Team_Typo']);
    });

    it('not admitted → basis none; bad role ids are refused', async () => {
      const res = await h.policy.preview({ groups: ['Team_Nobody'] });
      expect(res).toMatchObject({ admitted: false, admittedVia: null, access: { basis: 'none' } });

      const admin = (await h.policy.listRoles())[0]!;
      expect((await adminError(h.policy.preview({ roleIds: [admin.id] }))).body.code).toBe(
        'invalid',
      );
      expect((await adminError(h.policy.preview({ roleIds: ['nope'] }))).body.code).toBe(
        'not_found',
      );
    });
  });

  describe('export and import', () => {
    it('export → import of the same data changes nothing and writes no audit row', async () => {
      await finance();
      const data = await h.policy.exportPolicy(0);
      expect(data.exportedAt).toBe('1970-01-01T00:00:00.000Z');
      expect(data.roles.map((r) => r.kind)).toEqual(['admin', 'default', 'custom']);
      const rows = (await auditRows(h.ds)).length;
      const res = await h.policy.applyImport(data, ACTOR);
      expect(res).toEqual({
        dryRun: false,
        roles: [],
        unchangedRoles: 3,
        notices: [],
        auditId: null,
      });
      expect((await auditRows(h.ds)).length).toBe(rows);
    });

    it('dry run reports the diff and writes nothing; apply is one audited transaction', async () => {
      const { role } = await finance();
      const data = await h.policy.exportPolicy();
      const financeExport = data.roles.find((r) => r.kind === 'custom')!;
      const next = {
        ...data,
        roles: [
          ...data.roles.filter((r) => r.kind !== 'custom'),
          { ...financeExport, description: 'Updated' },
          { ...financeExport, groupName: 'Team_New', label: 'New' },
        ],
      };

      const dry = await h.policy.planImport(next);
      expect(dry.dryRun).toBe(true);
      expect(dry.roles.map((c) => [c.change, c.label])).toEqual([
        ['update', 'Finance'],
        ['create', 'New'],
      ]);
      expect(dry.notices).toContainEqual({ code: 'relogin_required', roleLabel: 'New' });
      expect((await h.policy.listRoles()).length).toBe(3);

      const res = await h.policy.applyImport(next, ACTOR);
      expect(res.auditId).toEqual(expect.any(String));
      const roles = await h.policy.listRoles();
      expect(roles.map((r) => r.label)).toEqual(['Administrator', 'Standard', 'Finance', 'New']);
      // Matched on group name: same id, version bumped.
      expect(roles.find((r) => r.id === role.id)).toMatchObject({
        description: 'Updated',
        version: 2,
      });
      const last = (await auditRows(h.ds)).at(-1)!;
      expect(last).toMatchObject({
        id: res.auditId,
        action: 'import.applied',
        targetType: 'import',
      });
      expect(JSON.parse(last.afterJson).roles).toHaveLength(4);
    });

    it('import deletes custom roles it does not list', async () => {
      await finance();
      const data = await h.policy.exportPolicy();
      const def = data.roles.find((r) => r.kind === 'default')!;
      const next = {
        ...data,
        roles: [
          data.roles.find((r) => r.kind === 'admin')!,
          { ...def, sources: ['jira' as const] },
        ],
      };
      const res = await h.policy.applyImport(next, ACTOR);
      expect(res.roles.map((c) => c.change).sort()).toEqual(['delete', 'update']);
      expect(res.notices).toEqual([]);
      expect((await h.policy.listRoles()).map((r) => r.kind)).toEqual(['admin', 'default']);
    });

    it('import cannot change the fixed parts of the admin role, and needs both system roles', async () => {
      const data = await h.policy.exportPolicy();
      const bad = {
        ...data,
        roles: data.roles.map((r) => (r.kind === 'admin' ? { ...r, label: 'Baas' } : r)),
      };
      const err = await adminError(h.policy.applyImport(bad, ACTOR));
      expect(err.body).toMatchObject({ code: 'immutable', field: 'roles[0].label' });

      const missing = await adminError(
        h.policy.planImport({ ...data, roles: data.roles.filter((r) => r.kind !== 'default') }),
      );
      expect(missing.body).toMatchObject({ code: 'invalid', field: 'roles' });
    });
  });

  describe('status', () => {
    it('reports the config side and the policy version', () => {
      expect(h.policy.status()).toEqual({
        enabled: true,
        admission: 'requiredGroupOrRole',
        roleGroupPrefixes: ['Polder_', 'Team_'],
        agents: ['confluence', 'jira', 'filesystem'],
        requiredGroup: REQUIRED_GROUP,
        adminGroup: ADMIN_GROUP,
        sessionsNotBefore: null,
        policyVersion: h.policy.policyVersion,
      });
    });

    it('statusLine: counts stored roles, no group names', async () => {
      await finance();
      expect(h.policy.statusLine()).toBe(
        'access: enabled=true admission=requiredGroupOrRole roles=3',
      );
      await h.ds.destroy();
      h.policy.invalidate();
      expect(h.policy.statusLine()).toMatch(/roles=0 policy=unreadable$/);
    });
  });
});
