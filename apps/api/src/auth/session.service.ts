/**
 * SessionService: signs and verifies the BFF session-cookie JWT.
 *
 * We deliberately do NOT use the identity provider's access_token as the
 * browser-facing cookie:
 *   - access_tokens have their own short lifetime managed by the provider;
 *   - they may grow large (especially with role mappers);
 *   - exposing them to the browser creates a useful credential leak target.
 *
 * Instead the gateway mints its own compact session JWT (HS256) after a
 * successful code exchange. The signing key comes from POLDER_SESSION_SECRET
 * (at least 32 characters), never from a file. In dev mode an unset variable
 * means a random key per boot, with a warning; in prod mode (POLDER_MODE=prod
 * or NODE_ENV=production) it is a boot failure.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';

import { runtimeMode } from '../config/configuration';

import type { SessionPayload } from './session.types';
import { SESSION_SECRET } from './auth.tokens';

/** Environment variable holding the session signing key. */
export const SESSION_SECRET_ENV = 'POLDER_SESSION_SECRET';
const SESSION_SECRET_MIN_LENGTH = 32;

@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);

  constructor(@Inject(SESSION_SECRET) private readonly secret: Uint8Array) {}

  static loadSecretFromEnv(env: NodeJS.ProcessEnv = process.env): Uint8Array {
    const log = new Logger(SessionService.name);
    const fromEnv = env[SESSION_SECRET_ENV];
    if (typeof fromEnv === 'string' && fromEnv.length >= SESSION_SECRET_MIN_LENGTH) {
      return new TextEncoder().encode(fromEnv);
    }
    // A short key is a mistake, not a request for an ephemeral one.
    if (typeof fromEnv === 'string' && fromEnv.length > 0) {
      throw new Error(
        `${SESSION_SECRET_ENV} must be at least ${SESSION_SECRET_MIN_LENGTH} characters, refusing to boot`,
      );
    }
    // Prod mode counts as production: an ephemeral secret would sign every
    // user out on each restart.
    if (env['NODE_ENV'] === 'production' || runtimeMode(env) === 'prod') {
      throw new Error(
        `${SESSION_SECRET_ENV} must be set (at least ${SESSION_SECRET_MIN_LENGTH} characters) in prod mode, refusing to boot`,
      );
    }
    const bytes = randomBytes(32);
    log.warn(
      `${SESSION_SECRET_ENV} is not set: generated an ephemeral random key for dev mode. Sessions will not survive a restart.`,
    );
    return bytes;
  }

  async sign(payload: Omit<SessionPayload, 'iat' | 'exp'>, maxAgeMs: number): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + Math.floor(maxAgeMs / 1000);
    const fullPayload = { ...payload, iat: now, exp };
    return new SignJWT(fullPayload as unknown as Record<string, unknown>)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .sign(this.secret);
  }

  async verify(token: string): Promise<SessionPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.secret, { algorithms: ['HS256'] });
      // jose returns a JWTPayload; we shape-check the fields we rely on.
      if (
        typeof payload['sub'] !== 'string' ||
        typeof payload['authorized'] !== 'boolean' ||
        typeof payload['iat'] !== 'number' ||
        typeof payload['exp'] !== 'number'
      ) {
        return null;
      }
      return payload as unknown as SessionPayload;
    } catch (err) {
      // Invalid signature, expired, malformed: treated as anonymous.
      this.logger.debug(
        `session verify failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }
}
