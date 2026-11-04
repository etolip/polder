/**
 * AuthGuard: the session checks, with the roles-and-permissions rules:
 *
 *   - access.enabled true: a session without `accessSchema` (minted before
 *     the switch, so without role groups) is a 401;
 *   - access.sessionsNotBefore: once passed, a session issued before it is a
 *     401; a value still in the future is not enforced (no login loop);
 *   - access.enabled false: a session without requiredGroup is a 403
 *     (rollback: whoever got in through a role alone loses access);
 *   - without the AccessModule the guard keeps its pre-RBAC checks only;
 *   - every 401 and 403 carries a machine-readable `code` for the web app.
 *
 * Real SessionService and jose tokens; no Nest module needed.
 */

import { randomBytes } from 'node:crypto';
import {
  ForbiddenException,
  HttpException,
  Logger,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SignJWT } from 'jose';

import type { AccessSettings } from '../access/access.settings';
import {
  ADMIN_GROUP,
  CUSTOM_GROUP,
  REQUIRED_GROUP,
  testSettings,
} from '../access/access.test-utils';
import type { AccessConfig, KeycloakConfig } from '../config/configuration';

import { AuthGuard } from './auth.guard';
import type { KeycloakService } from './keycloak.service';
import { SessionService } from './session.service';
import { SESSION_ACCESS_SCHEMA, type SessionPayload } from './session.types';

const CFG = {
  requiredGroup: REQUIRED_GROUP,
  adminGroup: ADMIN_GROUP,
  sessionCookieName: 'polder_session',
} as KeycloakConfig;

const HOUR_S = 3600;

function nowS(): number {
  return Math.floor(Date.now() / 1000);
}

/** The JSON body a rejected guard call would answer with. */
async function errorBody(result: Promise<boolean>): Promise<unknown> {
  try {
    await result;
  } catch (err) {
    return (err as HttpException).getResponse();
  }
  throw new Error('the guard let the request through');
}

describe('AuthGuard', () => {
  const secret = randomBytes(32);
  const sessions = new SessionService(secret);

  beforeEach(() => {
    for (const level of ['log', 'warn', 'debug'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  /** A signed session cookie value with an explicit iat (epoch seconds). */
  async function token(
    payload: Partial<Omit<SessionPayload, 'iat' | 'exp'>>,
    iat: number = nowS(),
  ): Promise<string> {
    return new SignJWT({ sub: 'u1', authorized: true, ...payload, iat, exp: nowS() + HOUR_S })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(secret);
  }

  function guard(
    access?: Partial<AccessConfig>,
    opts: { isPublic?: boolean; wired?: boolean } = {},
  ) {
    const reflector = { getAllAndOverride: () => opts.isPublic === true } as unknown as Reflector;
    const settings: AccessSettings | undefined =
      opts.wired === false ? undefined : testSettings({ access: { ...access } });
    return new AuthGuard(sessions, {} as KeycloakService, reflector, CFG, settings);
  }

  function run(g: AuthGuard, cookie?: string) {
    const req = { cookies: cookie === undefined ? {} : { polder_session: cookie } } as Request & {
      session?: SessionPayload;
      userId?: string;
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => undefined,
      getClass: () => undefined,
    } as unknown as ExecutionContext;
    return { result: g.canActivate(context), req };
  }

  describe('basics (unchanged)', () => {
    it('lets a public route through without a cookie', async () => {
      await expect(run(guard(undefined, { isPublic: true })).result).resolves.toBe(true);
    });

    it('401 without a cookie, 401 on an invalid one', async () => {
      await expect(run(guard()).result).rejects.toThrow('No session cookie');
      await expect(run(guard(), 'not-a-jwt').result).rejects.toThrow('Invalid or expired session');
    });

    it('puts a machine-readable code in the 401 body', async () => {
      expect(await errorBody(run(guard()).result)).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'No session cookie',
        code: 'session_missing',
      });
      expect(await errorBody(run(guard(), 'not-a-jwt').result)).toMatchObject({
        statusCode: 401,
        code: 'session_invalid',
      });
    });

    it('403 on a session that is not authorized', async () => {
      const t = await token({ authorized: false, groups: [REQUIRED_GROUP] });
      const denied = run(guard(), t).result;
      await expect(denied).rejects.toBeInstanceOf(ForbiddenException);
      expect(await errorBody(denied)).toMatchObject({ statusCode: 403, code: 'group_required' });
    });

    it('puts the session and the user id on the request', async () => {
      const t = await token({ sub: 'sub-9', groups: [REQUIRED_GROUP] });
      const { result, req } = run(guard({ enabled: false }), t);
      await expect(result).resolves.toBe(true);
      expect(req.session).toMatchObject({ sub: 'sub-9', groups: [REQUIRED_GROUP] });
      expect(req.userId).toBe('sub-9');
    });
  });

  describe('without the AccessModule (bare module)', () => {
    it('keeps the pre-RBAC checks only: no group or schema rule', async () => {
      const t = await token({ groups: [ADMIN_GROUP] });
      await expect(run(guard(undefined, { wired: false }), t).result).resolves.toBe(true);
    });
  });

  describe('access.enabled true', () => {
    it('401 for a session without accessSchema (minted before the switch)', async () => {
      const t = await token({ groups: [REQUIRED_GROUP, ADMIN_GROUP] });
      const denied = run(guard({ enabled: true }), t).result;
      await expect(denied).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(denied).rejects.toThrow(/sign in again/);
      expect(await errorBody(denied)).toMatchObject({ code: 'session_outdated' });
    });

    it('401 for an unknown accessSchema', async () => {
      const t = await token({ groups: [REQUIRED_GROUP], accessSchema: SESSION_ACCESS_SCHEMA + 1 });
      await expect(run(guard({ enabled: true }), t).result).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it.each([
      ['a role group only', [CUSTOM_GROUP]],
      ['adminGroup only', [ADMIN_GROUP]],
      ['requiredGroup', [REQUIRED_GROUP]],
    ])('lets a current session through (%s): the routes resolve the rest', async (_l, groups) => {
      const t = await token({ groups, accessSchema: SESSION_ACCESS_SCHEMA });
      await expect(run(guard({ enabled: true }), t).result).resolves.toBe(true);
    });
  });

  describe('access.enabled false (rollback safety)', () => {
    it.each([
      ['requiredGroup', [REQUIRED_GROUP]],
      ['requiredGroup in another case', [REQUIRED_GROUP.toUpperCase()]],
      ['requiredGroup + role group, minted with the flag on', [REQUIRED_GROUP, CUSTOM_GROUP]],
    ])('lets a session with %s through', async (_l, groups) => {
      const t = await token({ groups, accessSchema: SESSION_ACCESS_SCHEMA });
      await expect(run(guard({ enabled: false }), t).result).resolves.toBe(true);
    });

    it('lets a pre-RBAC session through unchanged', async () => {
      const t = await token({ groups: [REQUIRED_GROUP, ADMIN_GROUP] });
      await expect(run(guard({ enabled: false }), t).result).resolves.toBe(true);
    });

    it.each([
      ['a role group only', [CUSTOM_GROUP]],
      ['adminGroup only', [ADMIN_GROUP]],
      ['no groups', []],
    ])('403 for a session with %s', async (_l, groups) => {
      const t = await token({ groups, accessSchema: SESSION_ACCESS_SCHEMA });
      const denied = run(guard({ enabled: false }), t).result;
      await expect(denied).rejects.toBeInstanceOf(ForbiddenException);
      await expect(denied).rejects.toThrow(`Access requires group "${REQUIRED_GROUP}"`);
    });

    it('403 for a session without a groups claim', async () => {
      const t = await token({});
      await expect(run(guard({ enabled: false }), t).result).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
  });

  describe('access.sessionsNotBefore (emergency re-login)', () => {
    const current = { groups: [REQUIRED_GROUP], accessSchema: SESSION_ACCESS_SCHEMA };

    it.each([true, false])(
      'passed: 401 for a session issued before it (enabled=%s)',
      async (enabled) => {
        const t = await token(current, nowS() - 2 * HOUR_S);
        const denied = run(
          guard({ enabled, sessionsNotBefore: Date.now() - HOUR_S * 1000 }),
          t,
        ).result;
        await expect(denied).rejects.toBeInstanceOf(UnauthorizedException);
        await expect(denied).rejects.toThrow(/sessionsNotBefore/);
        expect(await errorBody(denied)).toMatchObject({
          statusCode: 401,
          code: 'session_outdated',
        });
      },
    );

    it('passed: a session issued after it is fine', async () => {
      const t = await token(current, nowS() - 60);
      const notBefore = Date.now() - HOUR_S * 1000;
      await expect(
        run(guard({ enabled: true, sessionsNotBefore: notBefore }), t).result,
      ).resolves.toBe(true);
    });

    it('in the future: not enforced, so a fresh sign-in does not loop', async () => {
      // A session minted just now has an iat before the future instant.
      const fresh = await sessions.sign({ sub: 'u1', authorized: true, ...current }, 60_000);
      const notBefore = Date.now() + HOUR_S * 1000;
      await expect(
        run(guard({ enabled: true, sessionsNotBefore: notBefore }), fresh).result,
      ).resolves.toBe(true);
    });

    it('unset: old sessions are fine', async () => {
      const t = await token(current, nowS() - 7 * HOUR_S);
      await expect(run(guard({ enabled: true, sessionsNotBefore: null }), t).result).resolves.toBe(
        true,
      );
    });

    it('takes effect by itself once the instant passes', async () => {
      const t = await token(current, nowS() - 60);
      const notBefore = Date.now() + 5_000;
      const g = guard({ enabled: true, sessionsNotBefore: notBefore });
      await expect(run(g, t).result).resolves.toBe(true);
      jest.spyOn(Date, 'now').mockReturnValue(notBefore + 1);
      await expect(run(g, t).result).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
