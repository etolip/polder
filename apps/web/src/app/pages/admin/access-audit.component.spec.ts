/**
 * Behaviour spec for `AccessAuditPageComponent` (Administration → Change log):
 * newest first with time (in the browser's zone), actor, action and
 * target; the per-field diff when a row unfolds; the role filter; the
 * cursor for older pages; and the banner while access.enabled is false.
 * Texts are asserted in English, the catalog the specs run with.
 * The API is a plain stub; runs zoneless.
 */

import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type {
  AccessAuditEntry,
  AccessAuditPage,
  AccessAuditQuery,
  AccessRole,
  AccessStatusResponse,
} from '@polder-ai/shared-types';

import { AdminAccessError, AdminAccessService } from '../../services/admin-access.service';
import { formatAuditTime } from './access-admin.util';
import { AccessAuditPageComponent } from './access-audit.component';

const STATUS = { enabled: true } as AccessStatusResponse;

const HSE: AccessRole = {
  id: 'r-hse',
  kind: 'custom',
  groupName: 'team-finance',
  label: 'HSE-manager',
  description: '',
  enabled: true,
  sources: ['jira'],
  features: { localChat: true, documents: false },
  version: 1,
  createdAt: 0,
  updatedAt: 0,
  updatedBy: 'system',
};

const BASE = { actorSub: 'sub-1', actorName: 'alex', requestId: 'req' };

const UPDATED: AccessAuditEntry = {
  ...BASE,
  id: 'a-3',
  createdAt: Date.UTC(2026, 8, 29, 12, 3, 12),
  targetType: 'role',
  action: 'role.updated',
  targetId: 'r-hse',
  targetLabel: 'HSE-manager',
  before: HSE,
  after: {
    ...HSE,
    sources: ['filesystem'],
    features: { ...HSE.features, documents: true },
    version: 2,
  },
};

const IMPORTED: AccessAuditEntry = {
  ...BASE,
  id: 'a-2',
  createdAt: Date.UTC(2026, 0, 15, 8, 0, 0),
  targetType: 'import',
  action: 'import.applied',
  targetId: '',
  targetLabel: '',
  before: { roles: [HSE] },
  after: { roles: [{ ...HSE, enabled: false }] },
};

const SEED: AccessAuditEntry = {
  ...BASE,
  id: 'a-1',
  actorSub: 'system',
  actorName: '',
  createdAt: Date.UTC(2026, 0, 1, 0, 0, 0),
  targetType: 'role',
  action: 'seed',
  targetId: 'r-default',
  targetLabel: 'Standard',
  before: null,
  after: { ...HSE, id: 'r-default', kind: 'default', groupName: null, label: 'Standard' },
};

function all<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

function text(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }
}

/**
 * Controls without an accessible name (text, aria-label, aria-labelledby, a
 * <label> or a title) — the a11y-smoke rule, for this page's own states.
 */
function unnamedControls(root: HTMLElement): string[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role="button"]'),
  )
    .filter((el) => {
      const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      const labels = Array.from((el as HTMLInputElement).labels ?? [])
        .map((l) => l.textContent ?? '')
        .join(' ');
      const own =
        el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
          ? ''
          : (el.textContent ?? '');
      return ![el.getAttribute('aria-label'), labelledBy, labels, own, el.getAttribute('title')]
        .join(' ')
        .trim();
    })
    .map((el) => el.outerHTML.slice(0, 120));
}

type AuditApi = Pick<AdminAccessService, 'status' | 'listRoles' | 'audit'>;

async function setup(overrides: Partial<AuditApi> = {}) {
  const queries: AccessAuditQuery[] = [];
  const api: AuditApi = {
    status: async () => structuredClone(STATUS),
    listRoles: async () => [structuredClone(HSE)],
    audit: async (query = {}) => {
      queries.push({ ...query });
      if (query.roleId) return { entries: [structuredClone(UPDATED)], nextCursor: null };
      return query.cursor === 'c-2'
        ? { entries: [structuredClone(SEED)], nextCursor: null }
        : { entries: [structuredClone(UPDATED), structuredClone(IMPORTED)], nextCursor: 'c-2' };
    },
    ...overrides,
  };
  TestBed.configureTestingModule({
    imports: [AccessAuditPageComponent],
    providers: [provideZonelessChangeDetection(), { provide: AdminAccessService, useValue: api }],
  });
  const fixture = TestBed.createComponent(AccessAuditPageComponent);
  fixture.detectChanges();
  await settle(fixture);
  const el = fixture.nativeElement as HTMLElement;
  return {
    el,
    queries,
    settle: () => settle(fixture),
    click: async (target: HTMLElement) => {
      target.click();
      await settle(fixture);
    },
    /** Each row's time, actor, action and target. */
    rows: () =>
      all(el, '.entry').map((e) =>
        ['.when', '.who', '.what', '.target'].map((s) => text(e.querySelector(s))).join(' | '),
      ),
    button: (label: string) => all<HTMLButtonElement>(el, 'button').find((b) => text(b) === label),
  };
}

describe('AccessAuditPageComponent', () => {
  it('lists the newest page with time, actor, action and target', async () => {
    const page = await setup();
    expect(page.queries).toEqual([{ roleId: undefined }]);
    expect(page.rows()).toEqual([
      `${formatAuditTime(UPDATED.createdAt)} | alex | Role updated | HSE-manager`,
      `${formatAuditTime(IMPORTED.createdAt)} | alex | Import applied | Whole policy`,
    ]);
    expect(page.el.querySelector('.entry time')?.getAttribute('datetime')).toBe(
      '2026-09-29T12:03:12.000Z',
    );
    expect(page.el.querySelector('[data-testid="access-disabled"]')).toBeNull();
  });

  it('unfolds a row into its per-field diff', async () => {
    const page = await setup();
    const details = all<HTMLButtonElement>(page.el, '.entry .mini');
    expect(
      details.map((b) => [b.getAttribute('aria-expanded'), b.getAttribute('aria-label')]),
    ).toEqual([
      ['false', 'Details — Role updated: HSE-manager'],
      ['false', 'Details — Import applied: Whole policy'],
    ]);
    expect(page.el.querySelector('.diff')).toBeNull();

    await page.click(details[0]!);
    const diff = page.el.querySelector('#audit-a-3');
    expect(details[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(details[0]!.getAttribute('aria-controls')).toBe('audit-a-3');
    expect(all(diff!, 'li').map(text)).toEqual([
      'Sources: + Files, − Jira',
      'Document analysis: off → on',
    ]);
    await page.click(details[1]!);
    expect(all(page.el.querySelector('#audit-a-2')!, 'li').map(text)).toEqual([
      'Role "HSE-manager": Active: yes → no',
    ]);

    await page.click(details[0]!);
    expect(page.el.querySelector('#audit-a-3')).toBeNull();
  });

  it('adds the older page behind the cursor, until there is none', async () => {
    const page = await setup();
    await page.click(page.button('Older changes')!);
    expect(page.queries[1]).toEqual({ cursor: 'c-2', roleId: undefined });
    expect(page.rows()[2]).toBe(
      `${formatAuditTime(SEED.createdAt)} | system | Initial setup | Standard`,
    );
    expect(page.button('Older changes')).toBeUndefined();
  });

  it('filters on a role, and starts over from the newest page', async () => {
    const page = await setup();
    await page.click(page.button('Older changes')!);
    expect(page.rows().length).toBe(3);

    const filter = page.el.querySelector<HTMLSelectElement>('select[aria-label="Filter by role"]')!;
    expect(Array.from(filter.options).map((o) => o.text)).toEqual(['All changes', 'HSE-manager']);
    filter.value = 'r-hse';
    filter.dispatchEvent(new Event('input'));
    filter.dispatchEvent(new Event('change'));
    await page.settle();

    expect(page.queries.at(-1)).toEqual({ roleId: 'r-hse' });
    expect(page.rows()).toEqual([
      `${formatAuditTime(UPDATED.createdAt)} | alex | Role updated | HSE-manager`,
    ]);
    expect(page.button('Older changes')).toBeUndefined();
  });

  it('says when there is nothing to show', async () => {
    const page = await setup({ audit: async () => ({ entries: [], nextCursor: null }) });
    expect(text(page.el.querySelector('.muted'))).toBe('No changes yet.');
  });

  it('shows a failed load, and a failed older page, in an error banner', async () => {
    const failing = await setup({
      audit: () => Promise.reject(new AdminAccessError(502, 'API unreachable')),
    });
    expect(text(failing.el.querySelector('.banner-error'))).toBe(
      'Change log could not be loaded: API unreachable',
    );

    TestBed.resetTestingModule();
    let calls = 0;
    const page = await setup({
      audit: async (): Promise<AccessAuditPage> => {
        if (calls++ === 0) return { entries: [structuredClone(UPDATED)], nextCursor: 'c-2' };
        throw new AdminAccessError(0, 'Network error');
      },
    });
    await page.click(page.button('Older changes')!);
    expect(text(page.el.querySelector('.banner-error'))).toBe(
      'Older changes could not be loaded: Network error',
    );
    expect(page.rows().length).toBe(1);
  });

  it('names every control, with a row unfolded', async () => {
    const page = await setup();
    await page.click(page.el.querySelector<HTMLButtonElement>('.entry .mini')!);
    expect(unnamedControls(page.el)).toEqual([]);
  });

  it('shows the banner while roles are not enforced yet', async () => {
    const page = await setup({
      status: async () => ({ ...structuredClone(STATUS), enabled: false }),
    });
    expect(text(page.el.querySelector('[data-testid="access-disabled"]'))).toBe(
      'Roles are set up but not active yet. Set access.enabled: true in polder.yaml and restart the API.',
    );
  });
});
