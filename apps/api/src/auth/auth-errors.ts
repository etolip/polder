/**
 * Machine-readable codes on the 401 and 403 answers of the auth guards, so the web app can pick
 * its own (translated) text. The body keeps Nest's error shape and adds `code`:
 *
 *   { statusCode: 401, error: 'Unauthorized', message: 'No session cookie', code: 'session_missing' }
 *
 * The English `message` is for logs and API clients; the web app shows the text for `code`.
 */

import { ForbiddenException, UnauthorizedException } from '@nestjs/common';

export const AUTH_ERROR_CODES = [
  /** 401: no session cookie. Sign in. */
  'session_missing',
  /** 401: the session cookie is invalid or expired. Sign in again. */
  'session_invalid',
  /**
   * 401: the session predates a policy change (roles and permissions switched on, or
   * access.sessionsNotBefore). Sign in again; with autoLogin the web app may do it by itself.
   */
  'session_outdated',
  /** 403: signed in, but not a member of a group this route requires. */
  'group_required',
  /** 403: an admin-only route while no admin group is configured. */
  'admin_not_configured',
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/** The JSON body of a guard's 401 or 403. */
export interface AuthErrorBody {
  statusCode: 401 | 403;
  error: 'Unauthorized' | 'Forbidden';
  message: string;
  code: AuthErrorCode;
}

export function unauthorized(code: AuthErrorCode, message: string): UnauthorizedException {
  const body: AuthErrorBody = { statusCode: 401, error: 'Unauthorized', message, code };
  return new UnauthorizedException(body);
}

export function forbidden(code: AuthErrorCode, message: string): ForbiddenException {
  const body: AuthErrorBody = { statusCode: 403, error: 'Forbidden', message, code };
  return new ForbiddenException(body);
}
