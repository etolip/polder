/**
 * Tests for SessionService: sign/verify round-trip, tamper detection, and where the signing key
 * comes from (POLDER_SESSION_SECRET, required in prod mode).
 */

import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';

import { SESSION_SECRET_ENV, SessionService } from './session.service';

function newService(): SessionService {
  // Random per-test secret prevents accidental cross-test leakage.
  const secret = randomBytes(32);
  return new SessionService(secret);
}

describe('SessionService', () => {
  it('signs and verifies a session JWT round-trip', async () => {
    const svc = newService();
    const token = await svc.sign(
      {
        sub: 'user-1',
        username: 'alice',
        name: 'Alice',
        email: 'alice@example.com',
        authorized: true,
      },
      60_000,
    );
    const session = await svc.verify(token);
    expect(session).not.toBeNull();
    expect(session!.sub).toBe('user-1');
    expect(session!.username).toBe('alice');
    expect(session!.authorized).toBe(true);
    expect(session!.exp).toBeGreaterThan(session!.iat);
  });

  it('returns null when the token is signed by a different secret (tamper)', async () => {
    const a = newService();
    const b = newService();
    const tokenFromA = await a.sign({ sub: 'user-1', authorized: true }, 60_000);
    const result = await b.verify(tokenFromA);
    expect(result).toBeNull();
  });

  it('returns null on an obviously malformed token', async () => {
    const svc = newService();
    expect(await svc.verify('not-a-jwt')).toBeNull();
    expect(await svc.verify('')).toBeNull();
  });

  it('returns null when the JWT has expired', async () => {
    const svc = newService();
    // 0ms maxAge → exp == iat (already in the past once verify runs).
    const token = await svc.sign({ sub: 'u', authorized: true }, 0);
    // Allow jose's clock-tolerance to elapse.
    await new Promise((r) => setTimeout(r, 1100));
    const result = await svc.verify(token);
    expect(result).toBeNull();
  });

  it('keeps the encoded JWT well under the 4KB browser cookie limit even for verbose payloads', async () => {
    const svc = newService();
    const token = await svc.sign(
      {
        sub: 'user-with-very-long-keycloak-uuid-as-some-realms-issue',
        username: 'firstname.lastname.with.dots',
        name: 'Firstname Lastname With An Unusually Long Display Name',
        email: 'firstname.lastname.with.dots@example.org',
        authorized: true,
      },
      28_800_000,
    );
    expect(token.length).toBeLessThan(2048);
  });

  describe('loadSecretFromEnv()', () => {
    const LONG = 'x'.repeat(32);

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => jest.restoreAllMocks());

    it('reads the key from POLDER_SESSION_SECRET', () => {
      expect(SESSION_SECRET_ENV).toBe('POLDER_SESSION_SECRET');
      expect(
        Buffer.from(SessionService.loadSecretFromEnv({ POLDER_SESSION_SECRET: LONG })).toString(),
      ).toBe(LONG);
    });

    it('refuses a key shorter than 32 characters, also in dev mode', () => {
      expect(() => SessionService.loadSecretFromEnv({ POLDER_SESSION_SECRET: 'short' })).toThrow(
        /at least 32 characters/,
      );
    });

    it.each([{ POLDER_MODE: 'prod' }, { NODE_ENV: 'production' }])(
      'requires the key in %p',
      (env) => {
        expect(() => SessionService.loadSecretFromEnv(env)).toThrow(
          /POLDER_SESSION_SECRET must be set/,
        );
      },
    );

    it('falls back to an ephemeral random key in dev mode, with a warning', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn');
      const a = SessionService.loadSecretFromEnv({});
      const b = SessionService.loadSecretFromEnv({});
      expect(a).toHaveLength(32);
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('POLDER_SESSION_SECRET is not set'),
      );
    });
  });
});
