/**
 * Unit tests for the login flow decisions (`login-flow.ts`).
 *
 * `decideLoginView()` is pure, so every rule is pinned directly: the normal
 * automatic redirect, the 30 s loop guard, the logged-out note, each
 * `auth_error` code (and an unknown one), autoLogin switched off, and a
 * session that ends later in the page load. The storage and URL helpers run
 * against a stand-in browser, including storage that throws.
 */

import {
  AUTH_ERROR_PARAM,
  AUTO_LOGIN_AT_KEY,
  AUTO_LOGIN_LOOP_GUARD_MS,
  type AuthBrowser,
  HIDDEN_VIEW,
  LOGGED_OUT_KEY,
  type LoginDecisionInput,
  type LoginView,
  NO_LOGIN_MARKS,
  REDIRECTING_VIEW,
  authErrorReason,
  clearLoggedOut,
  clearLoginMarks,
  decideLoginView,
  manualView,
  markAutoLoginAttempt,
  markLoggedOut,
  readLoginMarks,
  takeAuthErrorParam,
} from './login-flow';

const NOW = 1_800_000_000_000;

/** First answer of the page load: Keycloak on, reachable, no session, nothing stored. */
function input(patch: Partial<LoginDecisionInput> = {}): LoginDecisionInput {
  return {
    firstAnswer: true,
    hasSession: false,
    enabled: true,
    reachable: true,
    autoLogin: true,
    marks: NO_LOGIN_MARKS,
    authError: null,
    previous: HIDDEN_VIEW,
    now: NOW,
    ...patch,
  };
}

/** A plain Storage over a Map. */
class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();
  get length(): number {
    return this.items.size;
  }
  clear(): void {
    this.items.clear();
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  setItem(key: string, value: string): void {
    this.items.set(key, String(value));
  }
}

/** Storage that refuses every access, as with blocked site data. */
class BlockedStorage extends MemoryStorage {
  override getItem(): string | null {
    throw new DOMException('blocked', 'SecurityError');
  }
  override setItem(): void {
    throw new DOMException('blocked', 'SecurityError');
  }
  override removeItem(): void {
    throw new DOMException('blocked', 'SecurityError');
  }
}

function browser(
  storage: Storage | null | (() => never),
  url = 'https://polder.example.test/',
): AuthBrowser & { replaced: string[] } {
  const replaced: string[] = [];
  return {
    replaced,
    navigate: () => undefined,
    storage: () => (typeof storage === 'function' ? storage() : storage),
    currentUrl: () => url,
    replaceUrl: (next) => replaced.push(next),
  };
}

describe('decideLoginView', () => {
  describe('first answer of a page load', () => {
    it('redirects to the login right away in the normal case', () => {
      expect(decideLoginView(input())).toEqual(REDIRECTING_VIEW);
    });

    it('shows nothing when a session exists', () => {
      expect(decideLoginView(input({ hasSession: true }))).toEqual(HIDDEN_VIEW);
    });

    it('shows nothing when Keycloak is off (404)', () => {
      expect(decideLoginView(input({ enabled: false }))).toEqual(HIDDEN_VIEW);
    });

    it('decides nothing while the gateway was not reached', () => {
      expect(decideLoginView(input({ reachable: false }))).toEqual(HIDDEN_VIEW);
    });

    describe('loop guard', () => {
      it('does not redirect again within 30 s of the last automatic attempt', () => {
        const marks = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW - 5_000 };
        expect(decideLoginView(input({ marks }))).toEqual(manualView('loop'));
      });

      it('still holds 1 ms before the window ends', () => {
        const marks = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW - AUTO_LOGIN_LOOP_GUARD_MS + 1 };
        expect(decideLoginView(input({ marks }))).toEqual(manualView('loop'));
      });

      it('redirects again once 30 s have passed', () => {
        const exactly = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW - AUTO_LOGIN_LOOP_GUARD_MS };
        const later = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW - 10 * 60_000 };
        expect(decideLoginView(input({ marks: exactly }))).toEqual(REDIRECTING_VIEW);
        expect(decideLoginView(input({ marks: later }))).toEqual(REDIRECTING_VIEW);
      });

      it('treats an attempt slightly in the future (clock set back) as recent, a far one as stale', () => {
        const soon = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW + 2_000 };
        const far = { ...NO_LOGIN_MARKS, lastAutoLoginAt: NOW + 24 * 3_600_000 };
        expect(decideLoginView(input({ marks: soon }))).toEqual(manualView('loop'));
        expect(decideLoginView(input({ marks: far }))).toEqual(REDIRECTING_VIEW);
      });
    });

    it('does not sign straight back in after a logout', () => {
      const marks = { lastAutoLoginAt: null, loggedOut: true };
      expect(decideLoginView(input({ marks }))).toEqual(manualView('logged-out'));
    });

    it('prefers the logged-out note over the loop guard', () => {
      const marks = { lastAutoLoginAt: NOW - 1_000, loggedOut: true };
      expect(decideLoginView(input({ marks }))).toEqual(manualView('logged-out'));
    });

    describe('auth_error from the callback', () => {
      it.each<[string, LoginView]>([
        ['forbidden', manualView('forbidden')],
        ['failed', manualView('failed')],
        ['cancelled', manualView('cancelled')],
        ['something-new', manualView('failed')],
        ['', manualView('failed')],
        ['<img src=x onerror=alert(1)>', manualView('failed')],
      ])('auth_error=%j → %j, never a redirect', (code, view) => {
        expect(decideLoginView(input({ authError: code }))).toEqual(view);
      });

      it('outranks the logged-out note and the loop guard', () => {
        const marks = { lastAutoLoginAt: NOW - 1_000, loggedOut: true };
        expect(decideLoginView(input({ authError: 'forbidden', marks }))).toEqual(
          manualView('forbidden'),
        );
      });

      it('is ignored once a session exists', () => {
        expect(decideLoginView(input({ authError: 'failed', hasSession: true }))).toEqual(
          HIDDEN_VIEW,
        );
      });
    });

    it('keeps the manual overlay when the gateway switched autoLogin off', () => {
      expect(decideLoginView(input({ autoLogin: false }))).toEqual(manualView('required'));
    });

    it('still explains a callback error or a logout with autoLogin off', () => {
      expect(decideLoginView(input({ autoLogin: false, authError: 'forbidden' }))).toEqual(
        manualView('forbidden'),
      );
      const marks = { lastAutoLoginAt: null, loggedOut: true };
      expect(decideLoginView(input({ autoLogin: false, marks }))).toEqual(manualView('logged-out'));
    });
  });

  describe('later answers in the same page load', () => {
    it('asks for a manual login when the session has expired — no redirect', () => {
      expect(decideLoginView(input({ firstAnswer: false, previous: HIDDEN_VIEW }))).toEqual(
        manualView('expired'),
      );
    });

    it('never redirects, whatever is stored', () => {
      const later = input({ firstAnswer: false, previous: HIDDEN_VIEW, marks: NO_LOGIN_MARKS });
      expect(decideLoginView(later).kind).not.toBe('redirecting');
    });

    it('treats a later "Keycloak on, no session" after a 404 as a non-first transition', () => {
      expect(decideLoginView(input({ firstAnswer: false, previous: HIDDEN_VIEW }))).toEqual(
        manualView('expired'),
      );
    });

    it.each<LoginView>([
      manualView('loop'),
      manualView('logged-out'),
      manualView('forbidden'),
      manualView('failed'),
      manualView('required'),
      manualView('expired'),
      REDIRECTING_VIEW,
    ])('keeps %j on screen', (previous) => {
      expect(decideLoginView(input({ firstAnswer: false, previous }))).toEqual(previous);
    });

    it('hides the overlay when a session shows up (e.g. signed in in another tab)', () => {
      const later = input({ firstAnswer: false, previous: manualView('loop'), hasSession: true });
      expect(decideLoginView(later)).toEqual(HIDDEN_VIEW);
    });
  });
});

describe('decideLoginView with an auth error code', () => {
  const base = {
    firstAnswer: true,
    hasSession: false,
    enabled: true,
    reachable: true,
    autoLogin: true,
    marks: NO_LOGIN_MARKS,
    authError: null,
    previous: HIDDEN_VIEW,
    now: 0,
  };

  it('shows "no access" for a 403 group_required, on the first and on a later answer', () => {
    expect(decideLoginView({ ...base, code: 'group_required' })).toEqual(manualView('forbidden'));
    expect(decideLoginView({ ...base, firstAnswer: false, code: 'group_required' })).toEqual(
      manualView('forbidden'),
    );
  });

  it('tells an outdated session from an expired one later in the page load', () => {
    const later = { ...base, firstAnswer: false };
    expect(decideLoginView({ ...later, code: 'session_outdated' })).toEqual(manualView('outdated'));
    expect(decideLoginView({ ...later, code: 'session_invalid' })).toEqual(manualView('expired'));
    expect(decideLoginView({ ...later, code: null })).toEqual(manualView('expired'));
  });

  it('still signs in by itself on the first answer with session_outdated', () => {
    expect(decideLoginView({ ...base, code: 'session_outdated' })).toEqual(REDIRECTING_VIEW);
  });
});

describe('authErrorReason', () => {
  it('maps forbidden and cancelled to themselves, anything else to failed, absence to null', () => {
    expect(authErrorReason(null)).toBeNull();
    expect(authErrorReason('forbidden')).toBe('forbidden');
    expect(authErrorReason('cancelled')).toBe('cancelled');
    expect(authErrorReason('failed')).toBe('failed');
    expect(authErrorReason('FORBIDDEN')).toBe('failed');
  });
});

describe('login marks in sessionStorage', () => {
  it('round-trips the attempt time and the logged-out note', () => {
    const b = browser(new MemoryStorage());
    expect(readLoginMarks(b)).toEqual(NO_LOGIN_MARKS);

    markAutoLoginAttempt(b, NOW);
    markLoggedOut(b);
    expect(readLoginMarks(b)).toEqual({ lastAutoLoginAt: NOW, loggedOut: true });

    clearLoggedOut(b);
    expect(readLoginMarks(b)).toEqual({ lastAutoLoginAt: NOW, loggedOut: false });

    markLoggedOut(b);
    clearLoginMarks(b);
    expect(readLoginMarks(b)).toEqual(NO_LOGIN_MARKS);
  });

  it('ignores a garbled attempt time', () => {
    const storage = new MemoryStorage();
    storage.setItem(AUTO_LOGIN_AT_KEY, 'not-a-number');
    expect(readLoginMarks(browser(storage)).lastAutoLoginAt).toBeNull();
  });

  it('uses the documented keys', () => {
    const storage = new MemoryStorage();
    const b = browser(storage);
    markAutoLoginAttempt(b, NOW);
    markLoggedOut(b);
    expect(storage.getItem(AUTO_LOGIN_AT_KEY)).toBe(String(NOW));
    expect(storage.getItem(LOGGED_OUT_KEY)).toBe('1');
  });

  it.each([
    ['storage that throws on access', new BlockedStorage()],
    ['no storage at all', null],
  ])('behaves as if nothing is stored with %s', (_label, storage) => {
    const b = browser(storage);
    expect(() => markAutoLoginAttempt(b, NOW)).not.toThrow();
    expect(() => markLoggedOut(b)).not.toThrow();
    expect(() => clearLoggedOut(b)).not.toThrow();
    expect(() => clearLoginMarks(b)).not.toThrow();
    expect(readLoginMarks(b)).toEqual(NO_LOGIN_MARKS);
    // So the first answer still redirects (the one attempt per page load).
    expect(decideLoginView(input({ marks: readLoginMarks(b) }))).toEqual(REDIRECTING_VIEW);
  });

  it('survives the sessionStorage getter itself throwing', () => {
    const b = browser(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(readLoginMarks(b)).toEqual(NO_LOGIN_MARKS);
    expect(() => markAutoLoginAttempt(b, NOW)).not.toThrow();
  });
});

describe('takeAuthErrorParam', () => {
  it('returns null and leaves the URL alone without the parameter', () => {
    const b = browser(null, 'https://polder.example.test/?q=1#x');
    expect(takeAuthErrorParam(b)).toBeNull();
    expect(b.replaced).toEqual([]);
  });

  it('takes the code off the URL and keeps the path, other parameters and the hash', () => {
    const b = browser(
      null,
      `https://192.0.2.10:4200/admin/roles?a=1&${AUTH_ERROR_PARAM}=forbidden&b=2#top`,
    );
    expect(takeAuthErrorParam(b)).toBe('forbidden');
    expect(b.replaced).toEqual(['/admin/roles?a=1&b=2#top']);
  });

  it('leaves a clean root URL when it was the only parameter', () => {
    const b = browser(null, 'https://polder.example.test/?auth_error=cancelled');
    expect(takeAuthErrorParam(b)).toBe('cancelled');
    expect(b.replaced).toEqual(['/']);
  });

  it('returns an empty value as such (it maps to failed)', () => {
    const b = browser(null, 'https://polder.example.test/?auth_error=');
    expect(takeAuthErrorParam(b)).toBe('');
    expect(authErrorReason('')).toBe('failed');
  });

  it('still reads the code when replacing the URL fails', () => {
    const b: AuthBrowser = {
      ...browser(null, 'https://polder.example.test/?auth_error=failed'),
      replaceUrl: () => {
        throw new Error('SecurityError');
      },
    };
    expect(takeAuthErrorParam(b)).toBe('failed');
  });

  it('returns null for a URL it cannot parse', () => {
    expect(takeAuthErrorParam(browser(null, ''))).toBeNull();
  });
});
