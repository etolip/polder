/**
 * Spec for `AdminAccessService`: the fetch() transport to /api/access-admin
 * (URL, method, body, headers, cookie credentials) for every endpoint, and
 * the error mapping — the API's AccessAdminErrorBody keeps its code and
 * field and gets the web app's text for the code (errors.admin.*), anything
 * else the text for its auth code or HTTP status (errors.*). Texts are
 * asserted in English, the catalog tests run with. `fetch` is replaced by a recording stub per test; the gateway
 * headers come from the shared API fetch (`http/api-transport.ts`).
 */

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AccessExport, UpsertAccessRoleRequest } from '@polder-ai/shared-types';

import { TRANSLATIONS } from '../../testing/i18n-testing';
import { ADMIN_ERROR_CODES, AdminAccessError, AdminAccessService } from './admin-access.service';

const ADMIN_TEXT = TRANSLATIONS.en['errors'].admin as Record<string, string>;
const ERROR_TEXT = TRANSLATIONS.en['errors'] as Record<string, string>;
import { CURRENT_USER_ID } from './identity.service';

interface Sent {
  url: string;
  init: RequestInit;
}

const BODY: UpsertAccessRoleRequest = {
  groupName: 'grp-polder-finance',
  label: 'Finance',
  description: '',
  enabled: true,
  sources: ['filesystem'],
  features: { localChat: true, documents: false },
};

const EXPORT: AccessExport = {
  schemaVersion: 1,
  exportedAt: '2026-09-29T10:00:00.000Z',
  roles: [],
};

describe('AdminAccessService', () => {
  const realFetch = globalThis.fetch;
  let sent: Sent[];
  let respond: (url: string) => Response | Promise<Response>;

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  function setup(): AdminAccessService {
    sent = [];
    respond = () => json({});
    globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      sent.push({ url, init });
      return respond(url);
    }) as typeof fetch;
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: CURRENT_USER_ID, useValue: signal('uid-42') },
      ],
    });
    return TestBed.inject(AdminAccessService);
  }

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** Method and path below /api/access-admin of every call so far. */
  function calls(): [string, string][] {
    return sent.map((s) => [s.init.method ?? 'GET', s.url.replace(/^.*\/api\/access-admin/, '')]);
  }

  function headers(i = 0): Headers {
    return new Headers(sent[i]!.init.headers);
  }

  async function failure(p: Promise<unknown>): Promise<AdminAccessError> {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err instanceof AdminAccessError).toBe(true);
    return err as AdminAccessError;
  }

  it('sends reads with the session cookie, a request id and the user id', async () => {
    const svc = setup();
    respond = () => json({ roles: [{ id: 'r-1' }] });
    expect(await svc.listRoles()).toEqual([{ id: 'r-1' }] as never);
    expect(calls()).toEqual([['GET', '/roles']]);
    expect(sent[0]!.init.credentials).toBe('include');
    expect(sent[0]!.init.body).toBeUndefined();
    expect(headers().get('Accept')).toBe('application/json');
    expect(headers().get('X-User-Id')).toBe('uid-42');
    expect(headers().get('X-Request-ID')?.length).toBeGreaterThan(0);
    expect(headers().has('Content-Type')).toBe(false);
  });

  it('calls every endpoint with its method, path and JSON body', async () => {
    const svc = setup();
    await svc.status();
    await svc.getRole('r 1');
    await svc.createRole(BODY);
    await svc.updateRole('r 1', { ...BODY, version: 3 });
    respond = () => new Response(null, { status: 204 });
    expect(await svc.deleteRole('r 1')).toBeUndefined();
    respond = () => json({});
    await svc.preview({
      roleIds: ['r-1'],
      groups: [],
      inRequiredGroup: false,
      inAdminGroup: false,
    });
    await svc.exportPolicy();
    await svc.importPolicy({ dryRun: true, data: EXPORT });

    expect(calls()).toEqual([
      ['GET', '/status'],
      ['GET', '/roles/r%201'],
      ['POST', '/roles'],
      ['PUT', '/roles/r%201'],
      ['DELETE', '/roles/r%201'],
      ['POST', '/preview'],
      ['GET', '/export'],
      ['POST', '/import'],
    ]);
    expect(sent[2]!.init.body).toBe(JSON.stringify(BODY));
    expect(headers(2).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(sent[3]!.init.body as string)).toEqual({ ...BODY, version: 3 });
    expect(JSON.parse(sent[5]!.init.body as string)).toEqual({
      roleIds: ['r-1'],
      groups: [],
      inRequiredGroup: false,
      inAdminGroup: false,
    });
    expect(JSON.parse(sent[7]!.init.body as string)).toEqual({ dryRun: true, data: EXPORT });
  });

  it('builds the audit query: page size 50, then cursor and role when given', async () => {
    const svc = setup();
    respond = () => json({ entries: [], nextCursor: null });
    await svc.audit();
    await svc.audit({ cursor: 'c/2', roleId: 'r-1' });
    expect(calls().map(([, path]) => path)).toEqual([
      '/audit?limit=50',
      '/audit?cursor=c%2F2&limit=50&roleId=r-1',
    ]);
  });

  it("keeps the code and field of the API error body and shows the web app's text for the code", async () => {
    const svc = setup();
    respond = () =>
      json(
        { statusCode: 409, code: 'version_conflict', message: 'The role changed meanwhile.' },
        409,
      );
    const conflict = await failure(svc.updateRole('r-1', { ...BODY, version: 1 }));
    expect([
      conflict.status,
      conflict.code,
      conflict.message,
      conflict.field,
      conflict.apiMessage,
    ]).toEqual([
      409,
      'version_conflict',
      'The role has changed in the meantime. Reload it.',
      null,
      'The role changed meanwhile.',
    ]);

    respond = () =>
      json(
        { statusCode: 400, code: 'invalid', message: 'Unknown source.', field: 'sources[0]' },
        400,
      );
    const invalid = await failure(svc.createRole(BODY));
    expect([invalid.code, invalid.field, invalid.message]).toEqual([
      'invalid',
      'sources[0]',
      'The data does not meet the rules. (field: sources[0])',
    ]);
    expect(invalid.text).toEqual({
      key: 'errors.admin.field',
      params: {
        message: { key: 'errors.admin.invalid', params: { max: 100, maxKb: 256 } },
        field: 'sources[0]',
      },
    });
  });

  it('has a text for every admin error code, and ignores codes it does not know', async () => {
    const svc = setup();
    for (const code of ADMIN_ERROR_CODES) {
      respond = () => json({ statusCode: 400, code, message: `m-${code}` }, 400);
      const err = await failure(svc.status());
      expect(err.code).toBe(code);
      expect(err.message).toBe(
        (ADMIN_TEXT[code] ?? '').replace('{{ max }}', '100').replace('{{ maxKb }}', '256'),
      );
      expect(err.message).not.toContain('{{');
    }
    respond = () => json({ statusCode: 400, code: 'something_else', message: 'Other.' }, 400);
    const other = await failure(svc.status());
    expect([other.code, other.message, other.apiMessage]).toEqual([
      null,
      ERROR_TEXT['unknown'],
      'Other.',
    ]);
  });

  it("explains the RoleGuard's 403 by its auth code", async () => {
    const svc = setup();
    respond = () =>
      json(
        {
          statusCode: 403,
          error: 'Forbidden',
          message: 'Access requires group',
          code: 'group_required',
        },
        403,
      );
    const err = await failure(svc.listRoles());
    expect([err.status, err.code, err.text]).toEqual([
      403,
      null,
      { key: 'errors.auth.forbidden.group_required' },
    ]);
    expect(err.message).toContain('not a member of the group');

    respond = () =>
      json(
        {
          statusCode: 403,
          error: 'Forbidden',
          message: 'Admin access is not configured',
          code: 'admin_not_configured',
        },
        403,
      );
    expect((await failure(svc.listRoles())).message).toBe(
      'Administration is not set up on this server.',
    );
  });

  it("reports the body parser's 413 as a too-large import", async () => {
    const svc = setup();
    respond = () => json({ statusCode: 413, message: 'request entity too large' }, 413);
    const err = await failure(svc.importPolicy({ dryRun: true, data: EXPORT }));
    expect([err.code, err.message]).toEqual([
      'too_large',
      'The import file is too large (at most 256 kB).',
    ]);
  });

  it('tells other failures by their status, keeping the API message for logs', async () => {
    const svc = setup();
    respond = () => json({ statusCode: 500, message: ['a', 'b'] }, 500);
    const failed = await failure(svc.status());
    expect([failed.message, failed.apiMessage]).toEqual([ERROR_TEXT['server'], 'a b']);
    respond = () => new Response('Bad gateway', { status: 502 });
    expect((await failure(svc.status())).message).toBe(ERROR_TEXT['server']);
    respond = () => new Response('', { status: 429 });
    expect((await failure(svc.status())).message).toBe(ERROR_TEXT['rate_limited']);
  });

  it('reports a network failure', async () => {
    const svc = setup();
    respond = () => Promise.reject(new TypeError('Failed to fetch'));
    const err = await failure(svc.status());
    expect([err.status, err.message]).toEqual([0, ERROR_TEXT['network']]);
  });
});
