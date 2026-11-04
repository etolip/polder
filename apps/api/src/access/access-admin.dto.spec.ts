/**
 * Request parsing of the admin API: strict shapes (unknown and missing keys
 * at every level, with the dotted field), the import's schemaVersion and
 * size limit, and the preview and audit query. The policy rules themselves
 * are covered by the controller spec (validation matrix) and the policy specs.
 */

import { Readable } from 'node:stream';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ACCESS_IMPORT_MAX_BYTES } from '@polder-ai/shared-types';
import type { AccessExport } from '@polder-ai/shared-types';

import {
  PREVIEW_MAX_GROUPS,
  accessImportBodyParser,
  parseAuditQuery,
  parseImportRequest,
  parsePreviewRequest,
  parseUpsertRoleRequest,
} from './access-admin.dto';
import { AccessAdminException } from './access.errors';
import { customRole } from './access.test-utils';

/** Request bodies as the table rows mutate them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>;

function adminError(fn: () => unknown): AccessAdminException {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AccessAdminException);
    return err as AccessAdminException;
  }
  throw new Error('expected an AccessAdminException');
}

function expectInvalid(fn: () => unknown, field: string): void {
  const err = adminError(fn);
  expect(err.getStatus()).toBe(400);
  expect(err.body).toEqual(expect.objectContaining({ code: 'invalid', field }));
}

function exportData(): AccessExport {
  const features = { localChat: true, documents: true };
  return {
    schemaVersion: 1,
    exportedAt: '2026-09-29T10:00:00.000Z',
    roles: [
      {
        kind: 'admin',
        groupName: null,
        label: 'Administrator',
        description: '',
        enabled: true,
        sources: 'all',
        features,
      },
      {
        kind: 'default',
        groupName: null,
        label: 'Standard',
        description: '',
        enabled: true,
        sources: ['jira'],
        features,
      },
    ],
  };
}

/** A JSON round trip, so the object is as the body parser would hand it over. */
function asBody<T>(value: T): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

describe('access-admin.dto', () => {
  describe('parseUpsertRoleRequest', () => {
    it('passes a well-formed body through, version included', () => {
      const body = { ...customRole(), version: 3 };
      expect(parseUpsertRoleRequest(asBody(body))).toEqual(body);
      expect(parseUpsertRoleRequest(asBody(customRole()))).toEqual(customRole());
    });

    it('returns a copy with only the known keys', () => {
      const body = asBody(customRole());
      const parsed = parseUpsertRoleRequest(body);
      expect(parsed).not.toBe(body);
      expect(parsed.features).not.toBe(body['features']);
      expect(parsed.sources).not.toBe(body['sources']);
    });

    it.each([
      ['a non-object body', [], 'body'],
      ['null', null, 'body'],
      ['an unknown key', { ...customRole(), id: 'x' }, 'id'],
      ['a missing key', (({ description: _d, ...rest }) => rest)(customRole()), 'description'],
      ['a missing groupName', (({ groupName: _g, ...rest }) => rest)(customRole()), 'groupName'],
      [
        'an unknown feature',
        customRole({ features: { ...customRole().features, extra: true } as never }),
        'features.extra',
      ],
      [
        'a missing feature',
        customRole({ features: { localChat: true } as never }),
        'features.documents',
      ],
      ['a removed key (models)', { ...customRole(), models: [] }, 'models'],
      ['a removed key (defaultModel)', { ...customRole(), defaultModel: null }, 'defaultModel'],
    ])('rejects %s', (_name, body, field) => {
      expectInvalid(() => parseUpsertRoleRequest(body === null ? null : asBody(body)), field);
    });

    it('rejects an own __proto__ key instead of letting it through', () => {
      const body = JSON.parse(
        `{"__proto__":{"admin":true},${JSON.stringify(customRole()).slice(1)}`,
      );
      expectInvalid(() => parseUpsertRoleRequest(body), '__proto__');
    });

    it('leaves wrongly typed values to the role rules (same field, their message)', () => {
      const body = { ...customRole(), features: 'yes', sources: 'all' };
      const parsed = parseUpsertRoleRequest(asBody(body)) as unknown as Record<string, unknown>;
      expect(parsed['features']).toBe('yes');
      expect(parsed['sources']).toBe('all');
    });
  });

  describe('parsePreviewRequest', () => {
    it('takes the four optional fields; no body is an empty request', () => {
      const body = {
        roleIds: ['r1'],
        groups: ['Team_X', 'polder_users'],
        inRequiredGroup: true,
        inAdminGroup: false,
      };
      expect(parsePreviewRequest(body)).toEqual(body);
      expect(parsePreviewRequest(undefined)).toEqual({});
      expect(parsePreviewRequest({})).toEqual({});
    });

    it.each([
      ['a non-object', 'x', 'body'],
      ['an unknown key', { roles: [] }, 'roles'],
      ['roleIds not a list', { roleIds: 'r1' }, 'roleIds'],
      ['a non-string role id', { roleIds: ['r1', 2] }, 'roleIds[1]'],
      ['an empty group name', { groups: [''] }, 'groups[0]'],
      ['an over-long group name', { groups: ['Team_' + 'x'.repeat(300)] }, 'groups[0]'],
      [
        'too many groups',
        { groups: Array.from({ length: PREVIEW_MAX_GROUPS + 1 }, (_, i) => `Team_${i}`) },
        'groups',
      ],
      ['a non-boolean flag', { inAdminGroup: 'yes' }, 'inAdminGroup'],
      ['null for a flag', { inRequiredGroup: null }, 'inRequiredGroup'],
    ])('rejects %s', (_name, body, field) => {
      expectInvalid(() => parsePreviewRequest(body), field);
    });
  });

  describe('parseAuditQuery', () => {
    it('maps the query strings; empty values count as absent, other keys are ignored', () => {
      expect(parseAuditQuery({ cursor: 'abc', limit: '50', roleId: 'r1', _: '123' })).toEqual({
        cursor: 'abc',
        limit: 50,
        roleId: 'r1',
      });
      expect(parseAuditQuery({ cursor: '', roleId: '' })).toEqual({});
      expect(parseAuditQuery(undefined)).toEqual({});
    });

    it('rejects a non-numeric limit and repeated parameters', () => {
      expectInvalid(() => parseAuditQuery({ limit: 'abc' }), 'limit');
      expectInvalid(() => parseAuditQuery({ limit: '-1' }), 'limit');
      expectInvalid(() => parseAuditQuery({ limit: '5.5' }), 'limit');
      expectInvalid(() => parseAuditQuery({ cursor: ['a', 'b'] }), 'cursor');
      expectInvalid(() => parseAuditQuery({ roleId: ['a', 'b'] }), 'roleId');
    });
  });

  describe('parseImportRequest', () => {
    it('passes a real export through, keeping only schema keys', () => {
      const body = { dryRun: true, data: exportData() };
      expect(parseImportRequest(asBody(body))).toEqual(body);
    });

    it.each<[string, (b: Loose) => void, string]>([
      ['an unknown top-level key', (b) => (b['force'] = true), 'force'],
      ['a missing dryRun', (b) => delete b['dryRun'], 'dryRun'],
      ['a non-boolean dryRun', (b) => (b['dryRun'] = 'true'), 'dryRun'],
      ['no data', (b) => (b['data'] = []), 'data'],
      ['an unknown key in data', (b) => (b['data'].comment = 'x'), 'comment'],
      ['a missing exportedAt', (b) => delete b['data'].exportedAt, 'exportedAt'],
      ['a bad exportedAt', (b) => (b['data'].exportedAt = 'yesterday'), 'exportedAt'],
      ['schemaVersion 2', (b) => (b['data'].schemaVersion = 2), 'schemaVersion'],
      ['schemaVersion "1"', (b) => (b['data'].schemaVersion = '1'), 'schemaVersion'],
      ['roles not a list', (b) => (b['data'].roles = {}), 'roles'],
      [
        'a removed key in data (modelSettings)',
        (b) => (b['data'].modelSettings = []),
        'modelSettings',
      ],
      ['a role that is no object', (b) => (b['data'].roles[1] = 'default'), 'roles[1]'],
      ['an unknown key in a role', (b) => (b['data'].roles[1].id = 'x'), 'roles[1].id'],
      ['a missing key in a role', (b) => delete b['data'].roles[1].kind, 'roles[1].kind'],
      [
        'a removed key in a role (models)',
        (b) => (b['data'].roles[1].models = []),
        'roles[1].models',
      ],
      [
        'an unknown feature',
        (b) => (b['data'].roles[0].features.hybridLight = false),
        'roles[0].features.hybridLight',
      ],
    ])('rejects %s', (_name, mutate, field) => {
      const body = asBody({ dryRun: false, data: exportData() }) as Loose;
      mutate(body);
      expectInvalid(() => parseImportRequest(body), field);
    });

    it('rejects a request above ACCESS_IMPORT_MAX_BYTES with 413 too_large', () => {
      const data = exportData();
      data.roles[1]!.description = 'x'.repeat(ACCESS_IMPORT_MAX_BYTES);
      const err = adminError(() => parseImportRequest(asBody({ dryRun: true, data })));
      expect(err.getStatus()).toBe(413);
      expect(err.body).toEqual(expect.objectContaining({ statusCode: 413, code: 'too_large' }));
    });

    it('rejects a non-object body', () => {
      expectInvalid(() => parseImportRequest('x'), 'body');
      expectInvalid(() => parseImportRequest(undefined), 'body');
    });

    it('does not type-check role values: that is the import rules’ job', () => {
      const data = exportData() as unknown as Loose;
      data['roles'][1].label = 42;
      const parsed = parseImportRequest({ dryRun: true, data }) as unknown as Loose;
      expect(parsed['data'].roles[1].label).toBe(42);
    });
  });

  describe('accessImportBodyParser', () => {
    beforeAll(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterAll(() => {
      jest.restoreAllMocks();
    });

    interface Outcome {
      next: unknown[] | null;
      status: number | null;
      body: unknown;
      reqBody: unknown;
    }

    /** Runs the reader on a fake request stream; resolves on next() or on the response. */
    function run(
      chunks: string[],
      headers: Record<string, string>,
      opts: { method?: string; limit?: number } = {},
    ): Promise<Outcome> {
      const req = Readable.from(chunks.map((c) => Buffer.from(c, 'utf8'))) as unknown as Request &
        Record<string, unknown>;
      req.method = opts.method ?? 'POST';
      req.headers = headers;
      return new Promise((resolve) => {
        const out: Outcome = { next: null, status: null, body: undefined, reqBody: undefined };
        const res = {
          status(code: number) {
            out.status = code;
            return res;
          },
          json(body: unknown) {
            out.body = body;
            resolve(out);
            return res;
          },
        } as unknown as Response;
        accessImportBodyParser(opts.limit)(req, res, (...args: unknown[]) => {
          out.next = args;
          out.reqBody = req.body;
          resolve(out);
        });
      });
    }

    const JSON_CHUNKED = { 'content-type': 'application/json', 'transfer-encoding': 'chunked' };

    it('reads a chunked JSON body within the limit and hands it on', async () => {
      const out = await run(['{"dryRun":', 'true}'], JSON_CHUNKED, { limit: 100 });
      expect(out.next).toEqual([]);
      expect(out.reqBody).toEqual({ dryRun: true });
    });

    it('a chunked body growing past the limit: 413 too_large, not handed on', async () => {
      const out = await run(['{"a":"', 'x'.repeat(80), '"}'], JSON_CHUNKED, { limit: 64 });
      expect(out.next).toBeNull();
      expect(out.status).toBe(413);
      expect(out.body).toEqual(expect.objectContaining({ code: 'too_large', statusCode: 413 }));
    });

    it('a declared Content-Length above the limit is refused without buffering', async () => {
      const out = await run(
        ['{}'],
        { 'content-type': 'application/json', 'content-length': '65' },
        { limit: 64 },
      );
      expect(out.status).toBe(413);
    });

    it('strips a byte-order mark; an empty body becomes {}', async () => {
      expect((await run(['﻿{"dryRun":false}'], JSON_CHUNKED)).reqBody).toEqual({ dryRun: false });
      expect(
        (await run([], { 'content-type': 'application/json', 'content-length': '0' })).reqBody,
      ).toEqual({});
    });

    it('malformed JSON: 400 invalid (body)', async () => {
      const out = await run(['{nope'], JSON_CHUNKED);
      expect(out.status).toBe(400);
      expect(out.body).toEqual(expect.objectContaining({ code: 'invalid', field: 'body' }));
    });

    it('a compressed body: 415', async () => {
      const out = await run(['x'], { ...JSON_CHUNKED, 'content-encoding': 'gzip' });
      expect(out.status).toBe(415);
    });

    it('other methods, other content types and bodiless requests pass through unread', async () => {
      const cases: [Record<string, string>, string][] = [
        [JSON_CHUNKED, 'GET'],
        [{ 'content-type': 'text/plain', 'transfer-encoding': 'chunked' }, 'POST'],
        [{ 'content-type': 'application/json' }, 'POST'],
      ];
      for (const [headers, method] of cases) {
        const out = await run(['{"a":1}'], headers, { method });
        expect(out.next).toEqual([]);
        expect(out.reqBody).toBeUndefined();
      }
    });

    it('is not named jsonParser (Nest would then skip its global JSON parser)', () => {
      expect(accessImportBodyParser().name).not.toBe('jsonParser');
      expect(accessImportBodyParser().name).not.toBe('urlencodedParser');
    });
  });
});
