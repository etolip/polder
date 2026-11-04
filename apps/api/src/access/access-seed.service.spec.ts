/**
 * The boot seed: the two system roles equal the pre-RBAC
 * behavior for the configured agents, one `seed` audit row each,
 * idempotent, and existing rows are never touched again.
 */

import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { UserEntity } from '../persistence/entities/user.entity';
import { createInMemoryDataSource } from '../persistence/test-utils';

import { seedRoles } from './access-seed.service';
import { ACTOR, accessHarness, auditRows, testSettings } from './access.test-utils';
import type { AccessHarness } from './access.test-utils';

describe('AccessSeedService', () => {
  let h: AccessHarness;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(async () => {
    h = await accessHarness(testSettings(), { seeded: false });
  });
  afterEach(async () => {
    if (h.ds.isInitialized) await h.ds.destroy();
  });

  it('inserts Administrator and Standard exactly as the current behavior', async () => {
    expect(h.seed.seed(1_234)).toEqual(['admin', 'default']);
    const [admin, def] = await h.policy.listRoles();
    expect(admin).toMatchObject({
      kind: 'admin',
      groupName: null,
      label: 'Administrator',
      description: '',
      enabled: true,
      sources: 'all',
      features: { localChat: true, documents: true },
      version: 1,
      createdAt: 1_234,
      updatedBy: 'system',
    });
    expect(def).toMatchObject({
      kind: 'default',
      groupName: null,
      label: 'Standard',
      enabled: true,
      sources: ['confluence', 'jira', 'filesystem'],
      features: { localChat: true, documents: true },
    });

    const rows = await auditRows(h.ds);
    expect(rows.map((r) => [r.action, r.actorSub, r.actorName, r.targetLabel]).sort()).toEqual([
      ['seed', 'system', '', 'Administrator'],
      ['seed', 'system', '', 'Standard'],
    ]);
    expect(rows.every((r) => r.beforeJson === '' && r.targetType === 'role')).toBe(true);
  });

  it('is idempotent and never rewrites an existing row, even after a config change', async () => {
    h.seed.seed();
    const def = (await h.policy.listRoles())[1]!;
    await h.policy.updateRole(
      def.id,
      {
        groupName: null,
        label: def.label,
        description: def.description,
        enabled: true,
        sources: ['filesystem'],
        features: { localChat: true, documents: false },
        version: def.version,
      },
      ACTOR,
    );
    const auditBefore = (await auditRows(h.ds)).length;

    const changed = await accessHarness(testSettings({ agents: ['jira'] }), {
      ds: h.ds,
      seeded: false,
    });
    expect(changed.seed.seed()).toEqual([]);
    expect(h.seed.seed()).toEqual([]);

    const roles = await changed.policy.listRoles();
    expect(roles).toHaveLength(2);
    expect(roles[1]).toMatchObject({ sources: ['filesystem'], version: 2 });
    expect((await auditRows(h.ds)).length).toBe(auditBefore);
  });

  it('only fills in a missing system role', async () => {
    h.seed.seed();
    await h.ds.query(`DELETE FROM "access_roles" WHERE "kind" = 'default'`);
    const adminId = (await h.policy.listRoles())[0]!.id;
    h.policy.invalidate();
    expect(h.seed.seed()).toEqual(['default']);
    const roles = await h.policy.listRoles();
    expect(roles.map((r) => r.kind)).toEqual(['admin', 'default']);
    expect(roles[0]!.id).toBe(adminId);
  });

  it('invalidates the policy cache so the seeded rows apply at once', async () => {
    expect((await h.policy.forGroups(['Polder_Users'])).basis).toBe('none');
    h.seed.seed();
    expect((await h.policy.forGroups(['Polder_Users'])).basis).toBe('default');
  });

  it('seeds while access.enabled is false, so roles can be prepared', async () => {
    const off = await accessHarness(testSettings({ access: { enabled: false } }), {
      seeded: false,
    });
    off.seed.onApplicationBootstrap();
    expect((await off.policy.listRoles()).map((r) => r.kind)).toEqual(['admin', 'default']);
    await off.ds.destroy();
  });

  it('logs instead of failing the boot when the tables are missing', async () => {
    const bare = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [UserEntity],
      synchronize: true,
    });
    await bare.initialize();
    const broken = await accessHarness(testSettings(), { ds: bare, seeded: false });
    expect(() => broken.seed.onApplicationBootstrap()).not.toThrow();
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.stringMatching(/^access seed failed: .*access_roles/),
    );
    await bare.destroy();
  });

  describe('seedRoles', () => {
    it('gives Standard exactly the configured agents', () => {
      const rows = seedRoles(testSettings({ agents: ['jira', 'filesystem'] }), 0);
      expect(rows.default.sources).toEqual(['jira', 'filesystem']);
      expect(rows.admin.sources).toBe('all');
    });
  });
});

describe('AccessSeedService with a fresh database per boot', () => {
  it('a second boot on the same database seeds nothing', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const ds = await createInMemoryDataSource();
    const first = await accessHarness(testSettings(), { ds });
    const second = await accessHarness(testSettings(), { ds, seeded: false });
    expect(second.seed.seed()).toEqual([]);
    expect((await auditRows(ds)).length).toBe(2);
    expect(first.policy.statusLine()).toContain('roles=2');
    await ds.destroy();
    jest.restoreAllMocks();
  });
});
