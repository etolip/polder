/**
 * Web client for the access-control admin API: roles, the preview, the
 * audit log and the export/import of the whole policy.
 *
 * Talks to the gateway under `/api/access-admin/**`, which sits behind
 * RoleGuard + @RequireAdmin(): that guard is the authorization boundary, the
 * admin pages are a convenience. Transport is plain `fetch()` through the
 * shared API fetch (`http/api-transport.ts`), which adds the session cookie,
 * X-Request-ID and X-User-Id.
 *
 * Errors become an AdminAccessError. For the API's own error body
 * (AccessAdminErrorBody) the error keeps `code` and `field`, carries the web
 * app's text for the code (`errors.admin.<code>`, see adminErrorText) and
 * keeps the API's English text as `apiMessage`; anything else (the
 * RoleGuard's 403 with an auth code, a body-parser 413, a proxy page, the
 * network) gets the text for its code or status (`errors.*`). `message` is
 * that text, translated in the language active when the error occurred.
 */

import { Service, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import {
  ACCESS_AUDIT_PAGE_SIZE,
  ACCESS_IMPORT_MAX_BYTES,
  ACCESS_MAX_CUSTOM_ROLES,
  type AccessAdminErrorCode,
  type AccessAuditPage,
  type AccessAuditQuery,
  type AccessExport,
  type AccessImportRequest,
  type AccessImportResult,
  type AccessPreviewRequest,
  type AccessPreviewResponse,
  type AccessRole,
  type AccessRoleSaveResponse,
  type AccessRolesResponse,
  type AccessStatusResponse,
  type UpsertAccessRoleRequest,
} from '@polder-ai/shared-types';

import { environment } from '../../environments/environment';
import { injectApiFetch } from '../http/api-transport';
import { adminErrorKey, httpErrorText } from '../i18n/error-texts';
import { type I18nText, i18nText } from '../i18n/i18n-text';
import { translateText } from '../i18n/i18n-text.pipe';

const IMPORT_MAX_KB = Math.round(ACCESS_IMPORT_MAX_BYTES / 1024);

/** Every AccessAdminErrorCode, for recognising the API's error body. */
export const ADMIN_ERROR_CODES: readonly AccessAdminErrorCode[] = [
  'invalid',
  'immutable',
  'duplicate',
  'version_conflict',
  'not_found',
  'system_role',
  'too_many_roles',
  'too_large',
];

/**
 * The web app's text for an admin API error code (`errors.admin.<code>`;
 * the API's own `message` is an English fallback), naming the rejected
 * field when the API sent one.
 */
export function adminErrorText(code: AccessAdminErrorCode, field: string | null = null): I18nText {
  const text = i18nText(adminErrorKey(code), {
    max: ACCESS_MAX_CUSTOM_ROLES,
    maxKb: IMPORT_MAX_KB,
  });
  return field ? i18nText('errors.admin.field', { message: text, field }) : text;
}

export class AdminAccessError extends Error {
  constructor(
    readonly status: number,
    /** The text to show, translated in the language active when the error occurred. */
    message: string,
    /** The API's error code; null when the body was not an AccessAdminErrorBody. */
    readonly code: AccessAdminErrorCode | null = null,
    /** Dotted path of the field the API rejected, e.g. "groupName" or "roles[3].sources[0]". */
    readonly field: string | null = null,
    /** The API's English text for `code`, when it sent one; for details and logs. */
    readonly apiMessage: string | null = null,
    /** `message` as a translation key, for a view that follows language switches. */
    readonly text: I18nText | null = null,
  ) {
    super(message);
    this.name = 'AdminAccessError';
  }
}

@Service()
export class AdminAccessService {
  private readonly apiFetch = injectApiFetch();
  private readonly transloco = inject(TranslocoService);
  private readonly base = `${environment.apiBaseUrl}/api/access-admin`;

  // ---- status -------------------------------------------------------- #
  status(): Promise<AccessStatusResponse> {
    return this.request<AccessStatusResponse>('GET', '/status');
  }

  // ---- roles --------------------------------------------------------- #
  /** System roles first (admin, default), then custom roles by label. */
  async listRoles(): Promise<AccessRole[]> {
    return (await this.request<AccessRolesResponse>('GET', '/roles')).roles;
  }

  getRole(id: string): Promise<AccessRole> {
    return this.request<AccessRole>('GET', `/roles/${encodeURIComponent(id)}`);
  }

  /** Creates a custom role; `body.version` must be absent. */
  createRole(body: UpsertAccessRoleRequest): Promise<AccessRoleSaveResponse> {
    return this.request<AccessRoleSaveResponse>('POST', '/roles', body);
  }

  /** Full replacement; `body.version` is the version the edit started from (409 when stale). */
  updateRole(id: string, body: UpsertAccessRoleRequest): Promise<AccessRoleSaveResponse> {
    return this.request<AccessRoleSaveResponse>('PUT', `/roles/${encodeURIComponent(id)}`, body);
  }

  /** Custom roles only; answers 204. */
  deleteRole(id: string): Promise<void> {
    return this.request<void>('DELETE', `/roles/${encodeURIComponent(id)}`);
  }

  // ---- preview ------------------------------------------------------- #
  preview(body: AccessPreviewRequest): Promise<AccessPreviewResponse> {
    return this.request<AccessPreviewResponse>('POST', '/preview', body);
  }

  // ---- audit log ----------------------------------------------------- #
  /** One page, newest first; pass the previous page's `nextCursor` for the next, older one. */
  audit(query: AccessAuditQuery = {}): Promise<AccessAuditPage> {
    const params = new URLSearchParams();
    if (query.cursor) params.set('cursor', query.cursor);
    params.set('limit', String(query.limit ?? ACCESS_AUDIT_PAGE_SIZE));
    if (query.roleId) params.set('roleId', query.roleId);
    return this.request<AccessAuditPage>('GET', `/audit?${params.toString()}`);
  }

  // ---- export / import ----------------------------------------------- #
  exportPolicy(): Promise<AccessExport> {
    return this.request<AccessExport>('GET', '/export');
  }

  /** `dryRun: true` only reports the changes; `dryRun: false` applies them in one transaction. */
  importPolicy(body: AccessImportRequest): Promise<AccessImportResult> {
    return this.request<AccessImportResult>('POST', '/import', body);
  }

  // ---- transport ----------------------------------------------------- #
  /** The API fetch adds the cookies, X-Request-ID and X-User-Id. */
  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await this.apiFetch(`${this.base}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw this.error(0, i18nText('errors.network'));
    }
    if (!res.ok) {
      const failure = await toFailure(res);
      throw this.error(res.status, failure.text, failure.code, failure.field, failure.apiMessage);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private error(
    status: number,
    text: I18nText,
    code: AccessAdminErrorCode | null = null,
    field: string | null = null,
    apiMessage: string | null = null,
  ): AdminAccessError {
    return new AdminAccessError(
      status,
      translateText(this.transloco, text),
      code,
      field,
      apiMessage,
      text,
    );
  }
}

interface Failure {
  text: I18nText;
  code: AccessAdminErrorCode | null;
  field: string | null;
  apiMessage: string | null;
}

/** What a failed response says: the API's code and field when it sent them, else its status. */
async function toFailure(res: Response): Promise<Failure> {
  const raw = await safeText(res);
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    // Not JSON: a proxy or error page. Fall through to the status texts.
  }
  const body =
    parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const code = ADMIN_ERROR_CODES.find((c) => c === body?.['code']) ?? null;
  const message = messageOf(body?.['message']);
  const field = typeof body?.['field'] === 'string' ? body['field'] : null;
  if (code) {
    return { text: adminErrorText(code, field), code, field, apiMessage: message || null };
  }
  if (res.status === 413) {
    // Express's body limit answers before the controller does.
    return { text: adminErrorText('too_large'), code: 'too_large', field: null, apiMessage: null };
  }
  // The RoleGuard's own 403 carries an auth code (group_required,
  // admin_not_configured); anything else is told by its status.
  return {
    text: httpErrorText(res.status, body),
    code: null,
    field: null,
    apiMessage: message || null,
  };
}

/** Nest sends `message` as a string, or as a list of them for validation errors. */
function messageOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ');
  return '';
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
