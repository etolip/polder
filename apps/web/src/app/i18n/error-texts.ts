/**
 * Message codes from the API, mapped to translation keys under `errors.*`.
 *
 * The gateway puts a stable `code` on every error body, fixed answer and
 * stream error (packages/shared-types); its English `message` is a fallback
 * for logs. The web app shows its own text per code:
 *
 *   errors.api.<ApiErrorCode>             ApiErrorBody (400/404/413/415/5xx)
 *   errors.access.<AccessDeniedCode>      policy 403 (see accessDeniedText)
 *   errors.auth.session.<code>.*          401 session_missing|invalid|outdated
 *   errors.auth.forbidden.<code>          403 group_required|admin_not_configured
 *   errors.auth.callback.<code>.*         ?auth_error=forbidden|failed|cancelled
 *   errors.rate_limited                   429 rate_limited
 *   errors.stream.<StreamErrorCode>       stream `error` events
 *   errors.answer.<AnswerCode>            fixed gateway answers (`answerCode`)
 *   errors.admin.<AccessAdminErrorCode>   admin API errors
 *
 * Without a known code the HTTP status decides (network, server, unknown).
 */

import { HttpErrorResponse } from '@angular/common/http';
import {
  API_ERROR_CODES,
  type AccessAdminErrorCode,
  type AnswerCode,
  AUTH_CALLBACK_ERRORS,
  AUTH_FORBIDDEN_CODES,
  type AuthCallbackError,
  RATE_LIMITED_CODE,
  SESSION_ERROR_CODES,
  type SessionErrorCode,
  type StreamErrorCode,
} from '@polder-ai/shared-types';

import { accessDeniedBody, accessDeniedText } from '../services/access.util';
import { type I18nText, i18nText } from './i18n-text';

/** The `code` of an error body, when it has a string one. */
export function bodyCode(body: unknown): string | null {
  if (body === null || typeof body !== 'object') {
    return null;
  }
  const code = (body as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function isOneOf<T extends string>(list: readonly T[], value: string | null): value is T {
  return value !== null && (list as readonly string[]).includes(value);
}

/** The text for an HTTP failure with `status` and JSON body `body`. */
export function httpErrorText(status: number, body: unknown): I18nText {
  const code = bodyCode(body);
  if (isOneOf(API_ERROR_CODES, code)) {
    return i18nText(`errors.api.${code}`);
  }
  if (status === 403) {
    const denied = accessDeniedBody(body);
    if (denied) {
      return accessDeniedText(denied);
    }
    if (isOneOf(AUTH_FORBIDDEN_CODES, code)) {
      return i18nText(`errors.auth.forbidden.${code}`);
    }
  }
  if (status === 401) {
    return i18nText(`${sessionErrorKey(code)}.body`);
  }
  if (status === 429 || code === RATE_LIMITED_CODE) {
    return i18nText('errors.rate_limited');
  }
  if (status === 413) {
    // Multer's own 413 for an upload above the size cap carries no code.
    return i18nText('errors.api.document_too_large');
  }
  if (status === 0) {
    return i18nText('errors.network');
  }
  if (status >= 500) {
    return i18nText('errors.server');
  }
  return i18nText('errors.unknown');
}

/**
 * The text for any thrown error: an HttpClient failure, a stream failure
 * with `status` and `body` (StreamHttpError, DocumentToolsError), a policy
 * 403 (AccessDeniedError), a network failure (TypeError from fetch) or
 * anything else.
 */
export function errorText(err: unknown): I18nText {
  if (err instanceof HttpErrorResponse) {
    return httpErrorText(err.status, err.error);
  }
  if (err && typeof err === 'object') {
    const { status, body } = err as { status?: unknown; body?: unknown };
    if (typeof status === 'number' && status > 0) {
      return httpErrorText(status, body ?? null);
    }
  }
  if (err instanceof TypeError) {
    // fetch() rejects with a TypeError when the server cannot be reached.
    return i18nText('errors.network');
  }
  return i18nText('errors.unknown');
}

/** Key prefix of a 401 code (`.title` / `.body`); an unknown code reads as session_missing. */
export function sessionErrorKey(code: string | null): string {
  const known: SessionErrorCode = isOneOf(SESSION_ERROR_CODES, code) ? code : 'session_missing';
  return `errors.auth.session.${known}`;
}

/** Key prefix of a sign-in callback outcome (`.title` / `.body`); unknown values read as failed. */
export function authCallbackErrorKey(raw: string | null): string {
  const known: AuthCallbackError = isOneOf(AUTH_CALLBACK_ERRORS, raw) ? raw : 'failed';
  return `errors.auth.callback.${known}`;
}

export function streamErrorText(code: StreamErrorCode | undefined): I18nText {
  return i18nText(`errors.stream.${code ?? 'stream_failed'}`);
}

export function answerCodeKey(code: AnswerCode): string {
  return `errors.answer.${code}`;
}

export function adminErrorKey(code: AccessAdminErrorCode): string {
  return `errors.admin.${code}`;
}
