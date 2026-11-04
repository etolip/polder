/**
 * The audit log read side: newest first, cursor paging without gaps or
 * repeats (also within one millisecond), the role filter, parsed snapshots,
 * and 400s for a bad cursor or limit. Rows of the removed external-model
 * catalog (target_type 'model') in an upgraded database are left out.
 */

import { Logger } from '@nestjs/common';
import type { AccessAuditEntry } from '@polder-ai/shared-types';

import { AccessAdminException } from './access.errors';
import { runAccessTransaction } from './access-store';
import { ACTOR, accessHarness, customRole } from './access.test-utils';
import type { AccessHarness } from './access.test-utils';

describe('AccessAuditService.page', () => {
  let h: AccessHarness;

  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    h = await accessHarness(); // two `seed` rows at t=1000
  });
  afterEach(async () => {
    await h.ds.destroy();
  });

  async function allPages(limit: number, roleId?: string): Promise<AccessAuditEntry[][]> {
    const pages: AccessAuditEntry[][] = [];
    let cursor: string | undefined;
    do {
      const page = await h.audit.page({ limit, cursor, roleId });
      pages.push(page.entries);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return pages;
  }

  it('pages newest first, each row exactly once', async () => {
    for (let i = 0; i < 5; i += 1) {
      await h.policy.createRole(
        customRole({ groupName: `Team_G${i}`, label: `Role ${i}` }),
        ACTOR,
        2_000 + i,
      );
    }
    // Two more in the same millisecond: the id breaks the tie.
    await h.policy.createRole(
      customRole({ groupName: 'Team_Same1', label: 'Same 1' }),
      ACTOR,
      9_000,
    );
    await h.policy.createRole(
      customRole({ groupName: 'Team_Same2', label: 'Same 2' }),
      ACTOR,
      9_000,
    );

    const pages = await allPages(3);
    expect(pages.map((p) => p.length)).toEqual([3, 3, 3]);
    const flat = pages.flat();
    expect(new Set(flat.map((e) => e.id)).size).toBe(9);
    const times = flat.map((e) => e.createdAt);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(flat.at(-1)!.action).toBe('seed');
  });

  it('the default page is 50 and the last page has no cursor', async () => {
    const page = await h.audit.page();
    expect(page.entries).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it('filters on one role', async () => {
    const { role } = await h.policy.createRole(customRole(), ACTOR, 2_000);
    await h.policy.updateRole(
      role.id,
      { ...customRole({ label: 'Finance team' }), version: 1 },
      ACTOR,
      3_000,
    );
    await h.policy.createRole(
      customRole({ groupName: 'Team_Other', label: 'Other' }),
      ACTOR,
      4_000,
    );
    const entries = (await allPages(1, role.id)).flat();
    expect(entries.map((e) => e.action)).toEqual(['role.updated', 'role.created']);
    expect(entries.every((e) => e.targetType === 'role' && e.targetId === role.id)).toBe(true);
  });

  it('returns parsed before/after snapshots', async () => {
    const { role } = await h.policy.createRole(customRole(), ACTOR, 2_000);
    const { role: renamed } = await h.policy.updateRole(
      role.id,
      { ...customRole({ label: 'Finance team' }), version: 1 },
      ACTOR,
      5_000,
    );
    const [entry] = (await h.audit.page({ limit: 1 })).entries;
    expect(entry).toEqual({
      id: expect.any(String),
      createdAt: 5_000,
      actorSub: ACTOR.sub,
      actorName: ACTOR.name,
      targetId: role.id,
      targetLabel: 'Finance team',
      requestId: ACTOR.requestId,
      targetType: 'role',
      action: 'role.updated',
      before: role,
      after: renamed,
    });
    const seed = (await allPages(50)).flat().find((e) => e.action === 'seed')!;
    expect(seed.before).toBeNull();
    expect(seed.after).toMatchObject({ kind: expect.stringMatching(/admin|default/) });
  });

  it('a corrupt snapshot does not break the page', async () => {
    runAccessTransaction(h.ds, (store) =>
      store.insertAudit({
        id: 'broken',
        createdAt: 99_000,
        actorSub: 's',
        actorName: '',
        action: 'role.updated',
        targetType: 'role',
        targetId: 'r',
        targetLabel: 'R',
        beforeJson: '{not json',
        afterJson: '',
        requestId: '',
      }),
    );
    const [entry] = (await h.audit.page({ limit: 1 })).entries;
    expect(entry).toMatchObject({ id: 'broken', before: null, after: null });
  });

  it('leaves the model rows of an upgraded database out, without gaps in the paging', async () => {
    await h.policy.createRole(customRole(), ACTOR, 2_000);
    for (const [id, at] of [
      ['legacy-1', 3_000],
      ['legacy-2', 3_000],
      ['legacy-3', 4_000],
    ] as const) {
      await h.ds.query(
        `INSERT INTO "access_audit_log" ("id", "created_at", "actor_sub", "action", "target_type",
           "target_id", "before_json", "after_json")
         VALUES (?, ?, 's', 'model.disabled', 'model', 'p/m', '{}', '{}')`,
        [id, at],
      );
    }
    const pages = await allPages(1);
    const flat = pages.flat();
    expect(flat.map((e) => e.action)).toEqual(['role.created', 'seed', 'seed']);
    expect(pages.every((p) => p.length === 1)).toBe(true);
    // The rows themselves stay: the log is append-only.
    const [{ n }] = await h.ds.query(`SELECT COUNT(*) AS "n" FROM "access_audit_log"`);
    expect(n).toBe(6);
  });

  it.each([0, 101, 2.5])('limit %p is a 400', async (limit) => {
    await expect(h.audit.page({ limit })).rejects.toMatchObject({
      body: { code: 'invalid', field: 'limit' },
    });
  });

  it.each([
    '',
    'not-base64-!',
    Buffer.from('abc|x').toString('base64url'),
    Buffer.from('1|a|b').toString('base64url'),
  ])('cursor %p is a 400', async (cursor) => {
    const err = await h.audit.page({ cursor }).catch((e) => e);
    expect(err).toBeInstanceOf(AccessAdminException);
    expect(err.body).toMatchObject({ statusCode: 400, code: 'invalid', field: 'cursor' });
  });
});
