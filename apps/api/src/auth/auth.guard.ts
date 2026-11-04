/**
 * AuthGuard: checks the BFF session cookie, validates the JWT, and asserts
 * the session passed the sign-in gate. Returns 401 on a missing or invalid
 * session, 403 on a group mismatch; both bodies carry a `code` (auth-errors.ts).
 *
 * Roles and permissions, when the AccessModule is wired (it always is in the
 * app):
 *   - access.enabled, session without `accessSchema` (minted before the
 *     switch, so without role groups) → 401: auto-login mints a new one;
 *   - access.sessionsNotBefore set and passed, session issued before it →
 *     401 (the emergency re-login). A value still in the future is not
 *     enforced: every session minted until then would loop through the sign-in;
 *   - access.enabled false, session without requiredGroup → 403: whoever got
 *     in through a role alone loses access once the flag is off (rollback).
 * Group names compare case-insensitively, as in the access resolver.
 *
 * Apply per-controller via `@UseGuards(AuthGuard)` or globally via
 * APP_GUARD (AuthModule does). AuthController routes (`/api/auth/*`) and the
 * public `/healthz` route MUST be excluded (see @Public decorator).
 */

import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { normaliseGroup } from '../access/access-resolver';
import { ACCESS_SETTINGS, type AccessSettings } from '../access/access.settings';
import type { KeycloakConfig } from '../config/configuration';

import { forbidden, unauthorized } from './auth-errors';
import { KEYCLOAK_CONFIG } from './auth.tokens';
import { KeycloakService } from './keycloak.service';
import { SessionService } from './session.service';
import { SESSION_ACCESS_SCHEMA, type SessionPayload } from './session.types';

export const PUBLIC_ROUTE_KEY = 'auth:public';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly sessions: SessionService,
    private readonly keycloak: KeycloakService,
    private readonly reflector: Reflector,
    @Inject(KEYCLOAK_CONFIG) private readonly cfg: KeycloakConfig,
    // Optional: without the (global) AccessModule, as in bare specs, the
    // guard keeps its pre-RBAC checks only.
    @Optional() @Inject(ACCESS_SETTINGS) private readonly access?: AccessSettings,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies ?? {};
    const token = cookies[this.cfg.sessionCookieName];
    if (!token) {
      throw unauthorized('session_missing', 'No session cookie');
    }
    const session = await this.sessions.verify(token);
    if (!session) {
      throw unauthorized('session_invalid', 'Invalid or expired session');
    }
    if (!session.authorized) {
      this.logger.warn(
        `user ${session.sub} (${session.username ?? '?'}) session is not authorized: required group "${this.cfg.requiredGroup}" missing at sign-in`,
      );
      throw forbidden('group_required', `Access requires group "${this.cfg.requiredGroup}"`);
    }
    if (this.access) this.checkAccessRules(session, this.access);
    // Surface the session on the request so downstream handlers can read it
    // without re-verifying, and replace the anonymous UUID-cookie userId the
    // IdentityMiddleware may have assigned.
    (req as Request & { session?: SessionPayload }).session = session;
    (req as Request & { userId?: string }).userId = session.sub;
    return true;
  }

  /** The roles-and-permissions rules of the header comment; throws on a violation. */
  private checkAccessRules(session: SessionPayload, settings: AccessSettings): void {
    const { enabled, sessionsNotBefore } = settings.access;
    if (
      sessionsNotBefore !== null &&
      Date.now() >= sessionsNotBefore &&
      session.iat * 1000 < sessionsNotBefore
    ) {
      this.logger.log(
        `user ${session.sub} session predates access.sessionsNotBefore; sign-in required`,
      );
      throw unauthorized(
        'session_outdated',
        'Session predates access.sessionsNotBefore; sign in again',
      );
    }
    if (enabled) {
      if (session.accessSchema !== SESSION_ACCESS_SCHEMA) {
        this.logger.log(
          `user ${session.sub} session predates roles and permissions; sign-in required`,
        );
        throw unauthorized(
          'session_outdated',
          'Session predates roles and permissions; sign in again',
        );
      }
      return;
    }
    const required = normaliseGroup(this.cfg.requiredGroup);
    const groups = Array.isArray(session.groups) ? session.groups : [];
    if (!groups.some((g) => typeof g === 'string' && normaliseGroup(g) === required)) {
      this.logger.warn(
        `user ${session.sub} (${session.username ?? '?'}) session lacks required group "${this.cfg.requiredGroup}" (access.enabled is false)`,
      );
      throw forbidden('group_required', `Access requires group "${this.cfg.requiredGroup}"`);
    }
  }
}
