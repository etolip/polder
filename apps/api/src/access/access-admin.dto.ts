/**
 * Request parsing of the admin API /api/access-admin/**.
 *
 * Shape only: the parse functions reject what is not the contract's shape —
 * a non-object body, an unknown or missing key, a wrong query value, an
 * import above ACCESS_IMPORT_MAX_BYTES or of another schemaVersion — and hand
 * over a copy with only the known keys. The policy rules themselves (types
 * and ranges of the role fields, uniqueness, system-role immutability, the
 * version check) live in AccessPolicyService / access-role.rules.ts, so they
 * hold for every caller. Every failure is an AccessAdminException, so the
 * response body is always an AccessAdminErrorBody with `field` set.
 *
 * Also the import route's own JSON body reader (`accessImportBodyParser`):
 * Express's default JSON limit is 100 kB, below ACCESS_IMPORT_MAX_BYTES, and
 * the global limit must stay as it is. main.ts mounts it on
 * ACCESS_ADMIN_IMPORT_PATH before Nest registers the global parser.
 */

import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ACCESS_IMPORT_MAX_BYTES, ACCESS_MAX_CUSTOM_ROLES } from '@polder-ai/shared-types';
import type {
  AccessAuditQuery,
  AccessExport,
  AccessImportRequest,
  AccessPreviewRequest,
  UpsertAccessRoleRequest,
} from '@polder-ai/shared-types';

import { AccessAdminException } from './access.errors';

/** The import route; main.ts mounts accessImportBodyParser() on it. */
export const ACCESS_ADMIN_IMPORT_PATH = '/api/access-admin/import';

/** Free group names in one preview (an admin may paste a user's whole group list). */
export const PREVIEW_MAX_GROUPS = 500;
/** Longest free group name or role id accepted in a preview or audit filter. */
export const PREVIEW_MAX_NAME_LENGTH = 256;

const ROLE_KEYS = ['groupName', 'label', 'description', 'enabled', 'sources', 'features'] as const;
const EXPORT_ROLE_KEYS = ['kind', ...ROLE_KEYS] as const;
const FEATURE_KEYS = ['localChat', 'documents'] as const;
const EXPORT_KEYS = ['schemaVersion', 'exportedAt', 'roles'] as const;
const IMPORT_KEYS = ['dryRun', 'data'] as const;
const PREVIEW_KEYS = ['roleIds', 'groups', 'inRequiredGroup', 'inAdminGroup'] as const;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Rejects every key outside `allowed` and requires each of `required`;
 * `path` prefixes the reported field, e.g. "roles[2]." or "features.".
 */
function checkKeys(
  obj: Json,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw AccessAdminException.invalid(path + key, `Unknown field: ${path + key}.`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(obj, key)) {
      throw AccessAdminException.invalid(path + key, `The field ${path + key} is missing.`);
    }
  }
}

/**
 * The role fields with only their known keys, down to features. Values of
 * the wrong type are passed on untouched: the role rules report those with
 * their own message and field.
 */
function roleShape(o: Json, path: string): Json {
  const out: Json = {};
  for (const key of ROLE_KEYS) out[key] = o[key];

  const features = o['features'];
  if (isObject(features)) {
    checkKeys(features, FEATURE_KEYS, FEATURE_KEYS, `${path}features.`);
    out['features'] = Object.fromEntries(FEATURE_KEYS.map((k) => [k, features[k]]));
  }
  const sources = o['sources'];
  if (Array.isArray(sources)) out['sources'] = [...sources];
  return out;
}

/** Body of POST /roles and PUT /roles/:id. `version` is checked by the policy (required on PUT, absent on POST). */
export function parseUpsertRoleRequest(input: unknown): UpsertAccessRoleRequest {
  if (!isObject(input)) {
    throw AccessAdminException.invalid('body', 'The role must be a JSON object.');
  }
  checkKeys(input, [...ROLE_KEYS, 'version'], ROLE_KEYS, '');
  const out = roleShape(input, '');
  if (Object.hasOwn(input, 'version')) out['version'] = input['version'];
  return out as unknown as UpsertAccessRoleRequest;
}

function stringList(value: unknown, field: string, max: number, what: string): string[] {
  if (!Array.isArray(value)) {
    throw AccessAdminException.invalid(field, `${what} must be a list of strings.`);
  }
  if (value.length > max) {
    throw AccessAdminException.invalid(field, `At most ${max} ${what.toLowerCase()} per preview.`);
  }
  return value.map((v: unknown, i) => {
    if (typeof v !== 'string' || v.length === 0 || v.length > PREVIEW_MAX_NAME_LENGTH) {
      throw AccessAdminException.invalid(
        `${field}[${i}]`,
        `Each item is a string of 1 to ${PREVIEW_MAX_NAME_LENGTH} characters.`,
      );
    }
    return v;
  });
}

/** Body of POST /preview. Everything optional; an empty body is a user in no relevant group. */
export function parsePreviewRequest(input: unknown): AccessPreviewRequest {
  if (input === undefined) return {};
  if (!isObject(input)) {
    throw AccessAdminException.invalid('body', 'The preview request must be a JSON object.');
  }
  checkKeys(input, PREVIEW_KEYS, [], '');
  const out: AccessPreviewRequest = {};
  if (input['roleIds'] !== undefined) {
    out.roleIds = stringList(input['roleIds'], 'roleIds', ACCESS_MAX_CUSTOM_ROLES, 'Roles');
  }
  if (input['groups'] !== undefined) {
    out.groups = stringList(input['groups'], 'groups', PREVIEW_MAX_GROUPS, 'Groups');
  }
  for (const key of ['inRequiredGroup', 'inAdminGroup'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw AccessAdminException.invalid(key, `${key} must be true or false.`);
    }
    out[key] = value;
  }
  return out;
}

/**
 * Query of GET /audit. An empty value counts as absent; `limit` must be a
 * whole number (its range is checked by AccessAuditService). Other query
 * keys are ignored, as usual for a GET.
 */
export function parseAuditQuery(query: unknown): AccessAuditQuery {
  const q = isObject(query) ? query : {};
  const one = (key: 'cursor' | 'limit' | 'roleId'): string | undefined => {
    const value = q[key];
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string' || value.length > PREVIEW_MAX_NAME_LENGTH) {
      throw AccessAdminException.invalid(key, `Give ${key} at most once, as a string.`);
    }
    return value;
  };
  const out: AccessAuditQuery = {};
  const cursor = one('cursor');
  if (cursor !== undefined) out.cursor = cursor;
  const limit = one('limit');
  if (limit !== undefined) {
    if (!/^\d{1,6}$/.test(limit)) {
      throw AccessAdminException.invalid('limit', 'limit must be a whole number.');
    }
    out.limit = Number(limit);
  }
  const roleId = one('roleId');
  if (roleId !== undefined) out.roleId = roleId;
  return out;
}

/**
 * Body of POST /import: `{ dryRun, data }` with `data` an export of schema
 * version 1. Strict: an unknown or missing key at any level is 400
 * `invalid`; fields inside `data` are reported relative to it, like the
 * import rules do ("roles[3].sources[0]"). Above ACCESS_IMPORT_MAX_BYTES
 * (measured as compact JSON) it is 413 `too_large` — defense in depth behind
 * the route's own body reader.
 */
export function parseImportRequest(input: unknown): AccessImportRequest {
  if (!isObject(input)) {
    throw AccessAdminException.invalid('body', 'Send { "dryRun": true|false, "data": <export> }.');
  }
  if (Buffer.byteLength(JSON.stringify(input), 'utf8') > ACCESS_IMPORT_MAX_BYTES) {
    throw AccessAdminException.tooLarge(ACCESS_IMPORT_MAX_BYTES);
  }
  checkKeys(input, IMPORT_KEYS, IMPORT_KEYS, '');
  if (typeof input['dryRun'] !== 'boolean') {
    throw AccessAdminException.invalid('dryRun', 'dryRun must be true or false.');
  }
  const data = input['data'];
  if (!isObject(data)) {
    throw AccessAdminException.invalid('data', 'The import contains no export of the roles.');
  }
  const schemaVersion = data['schemaVersion'];
  if (schemaVersion !== 1) {
    throw AccessAdminException.invalid(
      'schemaVersion',
      `Unknown schema version ${JSON.stringify(schemaVersion)}; this version reads schemaVersion 1.`,
    );
  }
  checkKeys(data, EXPORT_KEYS, EXPORT_KEYS, '');
  const exportedAt = data['exportedAt'];
  if (typeof exportedAt !== 'string' || Number.isNaN(Date.parse(exportedAt))) {
    throw AccessAdminException.invalid('exportedAt', 'exportedAt must be an ISO 8601 timestamp.');
  }
  const roles = data['roles'];
  if (!Array.isArray(roles)) {
    throw AccessAdminException.invalid('roles', 'The import contains no list of roles.');
  }
  const cleanRoles = roles.map((role: unknown, i) => {
    const path = `roles[${i}].`;
    if (!isObject(role)) {
      throw AccessAdminException.invalid(`roles[${i}]`, 'A role must be an object.');
    }
    checkKeys(role, EXPORT_ROLE_KEYS, EXPORT_ROLE_KEYS, path);
    return { kind: role['kind'], ...roleShape(role, path) };
  });
  return {
    dryRun: input['dryRun'],
    data: { schemaVersion: 1, exportedAt, roles: cleanRoles } as unknown as AccessExport,
  };
}

/* ---- the import route's JSON body reader ------------------------------- */

const importLogger = new Logger('AccessAdminImport');

function isJsonRequest(req: Request): boolean {
  const type = String(req.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return type === 'application/json' || /^application\/[^\s/]+\+json$/.test(type);
}

function hasBody(req: Request): boolean {
  return (
    req.headers['transfer-encoding'] !== undefined || req.headers['content-length'] !== undefined
  );
}

/**
 * JSON body reader for POST ACCESS_ADMIN_IMPORT_PATH with its own limit
 * (default ACCESS_IMPORT_MAX_BYTES), so the global 100 kB limit stays. It
 * reads the stream itself; the global parser then sees a consumed request
 * and skips it. Answers like the admin API does:
 *   - over the limit → 413 AccessAdminErrorBody `too_large` (after draining
 *     the upload, as body-parser does, so the client reads the answer);
 *   - malformed JSON → 400 `invalid` (field "body");
 *   - a compressed body → 415.
 * Other methods and content types pass through untouched. It runs before
 * the AuthGuard, like the global parser; nothing is logged but the size.
 *
 * NOTE: the returned function must not be called `jsonParser`: Nest skips
 * its own global JSON parser when a middleware of that name is already
 * mounted (ExpressAdapter.isMiddlewareApplied), which is why this is not
 * simply express.json({ limit }).
 */
export function accessImportBodyParser(
  limit: number = ACCESS_IMPORT_MAX_BYTES,
): (req: Request, res: Response, next: NextFunction) => void {
  return function accessImportBody(req: Request, res: Response, next: NextFunction): void {
    if (req.method !== 'POST' || !isJsonRequest(req) || !hasBody(req)) {
      next();
      return;
    }

    const encoding = String(req.headers['content-encoding'] ?? 'identity').toLowerCase();
    const declared = Number(req.headers['content-length']);
    let refused: 'encoding' | 'size' | null =
      encoding !== 'identity'
        ? 'encoding'
        : Number.isFinite(declared) && declared > limit
          ? 'size'
          : null;
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const settle = (): boolean => {
      if (settled) return false;
      settled = true;
      return true;
    };

    req.on('data', (chunk: Buffer) => {
      if (refused !== null) return; // drain only
      size += chunk.length;
      if (size > limit) {
        refused = 'size';
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (err: Error) => {
      if (settle()) next(err);
    });
    req.on('end', () => {
      if (!settle()) return;
      if (refused === 'size') {
        importLogger.warn(`access import refused: body above ${limit} bytes`);
        const body = AccessAdminException.tooLarge(limit).body;
        res.status(body.statusCode).json(body);
        return;
      }
      if (refused === 'encoding') {
        res.status(415).json({ statusCode: 415, message: 'Send the import uncompressed.' });
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '');
      try {
        req.body = text.trim() === '' ? {} : (JSON.parse(text) as unknown);
      } catch {
        const body = AccessAdminException.invalid('body', 'The import is not valid JSON.').body;
        res.status(body.statusCode).json(body);
        return;
      }
      next();
    });
  };
}
