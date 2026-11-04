/**
 * Unit tests for `AuthService`.
 *
 * The start-up splash waits for the first /api/auth/me probe to settle, so
 * `initialized` must flip to true on every outcome (session, 401/403, 404
 * when Keycloak is disabled, network error) and must not be confused with
 * `loading`, which starts out false before the probe is even sent.
 *
 * Only a usable answer (a session, 401/403, 404) changes the login state.
 * Before the first one `enabled` is false (no login overlay); after it, a
 * probe without a usable answer (429, 5xx, network error) keeps the last
 * known user and `enabled`, and an answer that arrives after a newer one
 * is ignored. Such a probe is retried on a backoff timer (honouring
 * Retry-After), and at once when the connectivity poll finds the gateway
 * back after finding it down.
 * ConnectivityService is a stub with writable signals (the real one polls
 * /healthz over fetch()); its factory counts how often it is created.
 *
 * Portable on purpose (no fake clocks or runner-specific spies): the global
 * setTimeout/clearTimeout are wrapped for each test, and timers of a second
 * or more — the retries — are held for the test to fire instead of run.
 *
 * The page itself (full-page navigation, sessionStorage, the URL) is a
 * stand-in AUTH_BROWSER that records navigations, over jsdom's
 * sessionStorage (cleared per test). The automatic-login block at the end
 * covers the wiring of `login-flow.ts`: one redirect on the first 401, the
 * loop guard, the logout note, `?auth_error=` and autoLogin from the 401 body.
 */

import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { environment } from '../../environments/environment';
import { AuthService, type SessionUser } from './auth.service';
import { ConnectivityService } from './connectivity.service';
import {
  AUTH_BROWSER,
  AUTO_LOGIN_AT_KEY,
  type AuthBrowser,
  LOGGED_OUT_KEY,
  manualView,
} from './login-flow';

const ME_URL = `${environment.apiBaseUrl}/api/auth/me`;
const LOGIN_URL = `${environment.apiBaseUrl}/api/auth/login`;
const LOGOUT_URL = `${environment.apiBaseUrl}/api/auth/logout`;
const USER: SessionUser = { sub: 'u-1', authorized: true, admin: false };

/** Lets the awaited probe run its `finally` after a flushed response. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A timer of a second or more, held instead of scheduled. */
interface HeldTimer {
  ms: number;
  run: () => void;
  cleared: boolean;
}

describe('AuthService', () => {
  let http: HttpTestingController;
  const online = signal(true);
  const probed = signal(false);
  let connectivityCreated: number;
  /** Probes AuthService asked the poll for, outside its own schedule. */
  let nudges: number;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  let held: HeldTimer[];
  /** Full-page navigations the service asked for. */
  let navigations: string[];
  /** The page URL at start-up, and what it was replaced with. */
  let pageUrl: string;
  let replacedUrls: string[];
  /** The tab's sessionStorage as the service sees it (swap for a throwing one). */
  let pageStorage: () => Storage | null;
  const page: AuthBrowser = {
    navigate: (url) => navigations.push(url),
    storage: () => pageStorage(),
    currentUrl: () => pageUrl,
    replaceUrl: (url) => replacedUrls.push(url),
  };

  /** Registers the providers of one page load (the stand-ins are shared). */
  function configure(): void {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AUTH_BROWSER, useValue: page },
        {
          provide: ConnectivityService,
          useFactory: () => {
            connectivityCreated++;
            return {
              online: online.asReadonly(),
              probed: probed.asReadonly(),
              probeOnce: () => {
                nudges++;
                return Promise.resolve();
              },
            };
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  }

  beforeEach(() => {
    navigations = [];
    pageUrl = 'https://127.0.0.1:4200/';
    replacedUrls = [];
    sessionStorage.clear();
    pageStorage = () => sessionStorage;
    held = [];
    globalThis.setTimeout = ((handler: () => void, ms = 0, ...args: unknown[]) => {
      if (ms < 1000) {
        return realSetTimeout(handler, ms, ...args);
      }
      const timer: HeldTimer = { ms, run: handler, cleared: false };
      held.push(timer);
      return timer;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((id?: unknown) => {
      const timer = held.find((t) => t === id);
      if (timer) {
        timer.cleared = true;
      } else {
        realClearTimeout(id as Parameters<typeof clearTimeout>[0]);
      }
    }) as unknown as typeof clearTimeout;

    online.set(true);
    probed.set(false);
    connectivityCreated = 0;
    nudges = 0;
    configure();
  });

  afterEach(() => {
    http.verify();
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    sessionStorage.clear();
  });

  /** The gateway gives no answer at all: connection refused, status 0. */
  function refuse(): void {
    http.expectOne(ME_URL).error(new ProgressEvent('network'));
  }

  /** The connectivity poll reaches the gateway (again); effects run. */
  function pollSeesGateway(): void {
    probed.set(true);
    online.set(true);
    TestBed.tick();
  }

  /** The connectivity poll finds the gateway down; effects run. */
  function pollSeesGatewayDown(): void {
    probed.set(true);
    online.set(false);
    TestBed.tick();
  }

  /** Delays of the retry timers still pending. */
  function pendingRetries(): number[] {
    return held.filter((t) => !t.cleared).map((t) => t.ms);
  }

  /** Runs the one pending retry timer, as if its delay had passed. */
  function fireRetry(): void {
    const pending = held.filter((t) => !t.cleared);
    expect(pending.length).toBe(1);
    pending[0]!.cleared = true;
    pending[0]!.run();
  }

  it('is not initialized while the initial /me probe is in flight', () => {
    const auth = TestBed.inject(AuthService);

    expect(auth.initialized()).toBe(false);
    expect(auth.loading()).toBe(true);

    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
  });

  it('initializes after a successful probe', async () => {
    const auth = TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(USER);
    await settle();

    expect(auth.initialized()).toBe(true);
    expect(auth.user()).toEqual(USER);
    expect(auth.enabled()).toBe(true);
    expect(auth.reachable()).toBe(true);
  });

  it('initializes after a 401 (no session) and asks for a login', async () => {
    const auth = TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    expect(auth.initialized()).toBe(true);
    expect(auth.user()).toBeNull();
    expect(auth.enabled()).toBe(true);
    expect(auth.loading()).toBe(false);
  });

  it('treats a 403 like a 401', async () => {
    const auth = TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(null, { status: 403, statusText: 'Forbidden' });
    await settle();

    expect(auth.user()).toBeNull();
    expect(auth.enabled()).toBe(true);
  });

  it('initializes after a 404 (Keycloak disabled)', async () => {
    const auth = TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(null, { status: 404, statusText: 'Not Found' });
    await settle();

    expect(auth.initialized()).toBe(true);
    expect(auth.enabled()).toBe(false);
    expect(auth.reachable()).toBe(true);
  });

  it('initializes after a network error without claiming a login is required', async () => {
    const auth = TestBed.inject(AuthService);

    refuse();
    await settle();

    expect(auth.initialized()).toBe(true);
    expect(auth.loading()).toBe(false);
    expect(auth.user()).toBeNull();
    expect(auth.reachable()).toBe(false);
    expect(auth.enabled()).toBe(false);
  });

  it('treats a failing gateway (5xx) like an unreachable one', async () => {
    const auth = TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(null, { status: 502, statusText: 'Bad Gateway' });
    await settle();

    expect(auth.reachable()).toBe(false);
    expect(auth.enabled()).toBe(false);
  });

  it('does not start the connectivity poller while the gateway answers', async () => {
    TestBed.inject(AuthService);

    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    TestBed.tick();

    expect(connectivityCreated).toBe(0);
  });

  it('asks again once the poll reaches the gateway, and then requires a login on 401', async () => {
    const auth = TestBed.inject(AuthService);
    refuse();
    await settle();
    TestBed.tick();

    // The poller starts; its first probe has not answered yet.
    expect(connectivityCreated).toBe(1);
    http.expectNone(ME_URL);

    // The poll finds the gateway down: still no new probe.
    probed.set(true);
    online.set(false);
    TestBed.tick();
    http.expectNone(ME_URL);

    pollSeesGateway();
    expect(auth.loading()).toBe(true);
    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    expect(auth.reachable()).toBe(true);
    expect(auth.enabled()).toBe(true);
    expect(auth.user()).toBeNull();
    expect(auth.loading()).toBe(false);
    expect(auth.initialized()).toBe(true);
  });

  it('leaves it to the retry timer while the poll reaches the gateway (throttled /me)', async () => {
    probed.set(true);
    const auth = TestBed.inject(AuthService);
    http.expectOne(ME_URL).flush(null, {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { 'Retry-After': '5' },
    });
    await settle();
    TestBed.tick();

    // Asking again right away would ignore Retry-After.
    http.expectNone(ME_URL);
    expect(pendingRetries()).toEqual([5000]);

    fireRetry();
    http.expectOne(ME_URL).flush(USER);
    await settle();

    expect(auth.user()).toEqual(USER);
    expect(auth.enabled()).toBe(true);
  });

  it('asks once per comeback, not over and over while there is still no answer', async () => {
    TestBed.inject(AuthService);
    refuse();
    await settle();
    pollSeesGatewayDown();
    pollSeesGateway();

    refuse();
    await settle();
    TestBed.tick();
    http.expectNone(ME_URL);

    // The next time the poll loses and finds the gateway, it asks again.
    pollSeesGatewayDown();
    pollSeesGateway();
    http.expectOne(ME_URL).flush(null, { status: 404, statusText: 'Not Found' });
    await settle();
  });

  describe('retries a probe without a usable answer', () => {
    it('after 2 s, 4 s, 8 s and so on, capped at 60 s', async () => {
      TestBed.inject(AuthService);
      refuse();
      await settle();

      const delays: number[] = [];
      for (let i = 0; i < 7; i++) {
        delays.push(...pendingRetries());
        fireRetry();
        refuse();
        await settle();
      }

      expect(delays).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    });

    it('keeps a throttled admin signed in and asks again after Retry-After', async () => {
      const ADMIN: SessionUser = {
        sub: 'u-2',
        username: 'j.jansen',
        authorized: true,
        admin: true,
      };
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(ADMIN);
      await settle();

      const throttled = auth.refresh();
      http.expectOne(ME_URL).flush(null, {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Retry-After': '30' },
      });
      await throttled;

      expect(auth.user()).toEqual(ADMIN);
      expect(pendingRetries()).toEqual([30000]);

      fireRetry();
      http.expectOne(ME_URL).flush(ADMIN);
      await settle();

      expect(auth.reachable()).toBe(true);
      expect(pendingRetries()).toEqual([]);
    });

    it('honours a Retry-After given as an HTTP date', async () => {
      TestBed.inject(AuthService);
      const at = new Date(Date.now() + 20_000).toUTCString();
      http.expectOne(ME_URL).flush(null, {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Retry-After': at },
      });
      await settle();

      const [delay] = pendingRetries();
      // HTTP dates have whole seconds.
      expect(delay).toBeGreaterThan(18_000);
      expect(delay).toBeLessThanOrEqual(20_000);
    });

    it('waits the backoff when it is longer than Retry-After, and at most 5 minutes for Retry-After', async () => {
      TestBed.inject(AuthService);
      refuse();
      await settle();
      fireRetry();
      refuse();
      await settle();
      fireRetry();
      http.expectOne(ME_URL).flush(null, {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Retry-After': '1' },
      });
      await settle();
      expect(pendingRetries()).toEqual([8000]);

      fireRetry();
      http.expectOne(ME_URL).flush(null, {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Retry-After': '86400' },
      });
      await settle();
      expect(pendingRetries()).toEqual([300_000]);
    });

    it('stops once a usable answer arrives, and starts over at 2 s after the next failure', async () => {
      const auth = TestBed.inject(AuthService);
      refuse();
      await settle();
      fireRetry();
      refuse();
      await settle();
      fireRetry();
      http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
      await settle();

      expect(pendingRetries()).toEqual([]);
      expect(auth.enabled()).toBe(true);

      const again = auth.refresh();
      refuse();
      await again;
      expect(pendingRetries()).toEqual([2000]);
    });

    it('replaces a pending retry with a newer probe, so only one timer ever runs', async () => {
      const auth = TestBed.inject(AuthService);
      refuse();
      await settle();
      expect(pendingRetries()).toEqual([2000]);

      const again = auth.refresh();
      expect(pendingRetries()).toEqual([]);
      refuse();
      await again;

      expect(pendingRetries()).toEqual([4000]);
    });

    it('has the poll probe at once when a retry reaches the gateway before it does', async () => {
      const auth = TestBed.inject(AuthService);
      refuse();
      await settle();
      pollSeesGatewayDown();

      fireRetry();
      http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
      await settle();

      expect(auth.enabled()).toBe(true);
      expect(nudges).toBe(1);
    });

    it('leaves the poll alone when it already reaches the gateway, or never lost it', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(USER);
      await settle();
      expect(nudges).toBe(0);

      const throttled = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 429, statusText: 'Too Many Requests' });
      await throttled;
      pollSeesGateway();
      fireRetry();
      http.expectOne(ME_URL).flush(USER);
      await settle();

      expect(nudges).toBe(0);
    });

    it('clears the retry timer when the app is torn down', async () => {
      TestBed.inject(AuthService);
      refuse();
      await settle();
      expect(pendingRetries()).toEqual([2000]);

      TestBed.resetTestingModule();

      expect(pendingRetries()).toEqual([]);
    });
  });

  it('keeps asking for a login when a later probe gets no answer', async () => {
    const auth = TestBed.inject(AuthService);
    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();
    expect(auth.enabled()).toBe(true);

    const again = auth.refresh();
    refuse();
    await again;

    expect(auth.enabled()).toBe(true);
    expect(auth.user()).toBeNull();
    expect(auth.reachable()).toBe(false);
  });

  it('keeps the known state on screen while a later refresh() is in flight', async () => {
    const auth = TestBed.inject(AuthService);
    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await settle();

    const again = auth.refresh();

    // No flicker: the login overlay and the header pill need `!loading`.
    expect(auth.loading()).toBe(false);
    expect(auth.enabled()).toBe(true);
    expect(auth.initialized()).toBe(true);
    http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await again;
  });

  describe('without a usable answer, the last known state stays', () => {
    const ADMIN: SessionUser = { sub: 'u-2', username: 'j.jansen', authorized: true, admin: true };

    async function signedIn(): Promise<AuthService> {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(ADMIN);
      await settle();
      return auth;
    }

    it('keeps the signed-in user when /me is throttled (429)', async () => {
      const auth = await signedIn();

      const again = auth.refresh();
      http
        .expectOne(ME_URL)
        .flush({ statusCode: 429 }, { status: 429, statusText: 'Too Many Requests' });

      expect(await again).toEqual(ADMIN);
      expect(auth.user()).toEqual(ADMIN);
      expect(auth.enabled()).toBe(true);
      expect(auth.reachable()).toBe(false);
    });

    it('keeps the signed-in user through a failing gateway (5xx) and a network error', async () => {
      const auth = await signedIn();

      const failing = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 503, statusText: 'Service Unavailable' });
      expect(await failing).toEqual(ADMIN);

      const refused = auth.refresh();
      refuse();
      expect(await refused).toEqual(ADMIN);

      expect(auth.user()).toEqual(ADMIN);
      expect(auth.enabled()).toBe(true);
      expect(auth.isAuthenticated()).toBe(true);
    });

    it('keeps Keycloak off (404) when a later probe gets no answer', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();

      const again = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 500, statusText: 'Internal Server Error' });
      await again;

      expect(auth.enabled()).toBe(false);
      expect(auth.user()).toBeNull();
    });

    it('treats an unexpected status like no answer', async () => {
      const auth = await signedIn();

      const again = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 418, statusText: "I'm a teapot" });
      await again;

      expect(auth.user()).toEqual(ADMIN);
      expect(auth.reachable()).toBe(false);
    });

    it('lets the next usable answer change the state again', async () => {
      const auth = await signedIn();
      const throttled = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 429, statusText: 'Too Many Requests' });
      await throttled;

      const again = auth.refresh();
      http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });

      expect(await again).toBeNull();
      expect(auth.user()).toBeNull();
      expect(auth.enabled()).toBe(true);
      expect(auth.reachable()).toBe(true);
    });
  });

  describe('refresh({ maxAgeMs })', () => {
    it('reuses an answer at most that old, without a request', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(USER);
      await settle();

      expect(await auth.refresh({ maxAgeMs: 60_000 })).toEqual(USER);
      expect(await auth.refresh({ maxAgeMs: 60_000 })).toEqual(USER);
      http.expectNone(ME_URL);
    });

    it('joins the probe in flight instead of sending a second one', async () => {
      const auth = TestBed.inject(AuthService);

      const joined = auth.refresh({ maxAgeMs: 60_000 });
      http.expectOne(ME_URL).flush(USER);

      expect(await joined).toEqual(USER);
    });

    it('sends a new probe once the answer is older', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(USER);
      await settle();
      const realNow = Date.now;
      Date.now = () => realNow() + 61_000;
      try {
        const again = auth.refresh({ maxAgeMs: 60_000 });
        http.expectOne(ME_URL).flush(null, { status: 401, statusText: 'Unauthorized' });
        expect(await again).toBeNull();
      } finally {
        Date.now = realNow;
      }
    });

    it('asks when there has been no usable answer yet, and resolves with the last known state', async () => {
      const auth = TestBed.inject(AuthService);
      refuse();
      await settle();

      const again = auth.refresh({ maxAgeMs: 60_000 });
      http.expectOne(ME_URL).flush(null, { status: 502, statusText: 'Bad Gateway' });

      expect(await again).toBeNull();
      expect(auth.enabled()).toBe(false);
    });
  });

  describe('out-of-order answers', () => {
    const ADMIN: SessionUser = { sub: 'u-2', username: 'j.jansen', authorized: true, admin: true };

    /** Answers the initial probe with a session, then sends two more probes. */
    async function twoInFlight(): Promise<{
      auth: AuthService;
      earlier: Promise<SessionUser | null>;
      later: Promise<SessionUser | null>;
    }> {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(ADMIN);
      await settle();
      const earlier = auth.refresh();
      const later = auth.refresh();
      return { auth, earlier, later };
    }

    it('ignores an earlier probe that answers after a newer one', async () => {
      const { auth, earlier, later } = await twoInFlight();
      const [first, second] = http.match(ME_URL);

      second!.flush(null, { status: 401, statusText: 'Unauthorized' });
      await later;
      first!.flush(ADMIN);

      // The slow earlier answer resolves with the state as it now is.
      expect(await earlier).toBeNull();
      expect(auth.user()).toBeNull();
      expect(auth.enabled()).toBe(true);
    });

    it('ignores an earlier probe without an answer once a newer one has answered', async () => {
      const { auth, earlier, later } = await twoInFlight();
      const [first, second] = http.match(ME_URL);

      second!.flush(ADMIN);
      await later;
      first!.error(new ProgressEvent('network'));
      await earlier;

      expect(auth.reachable()).toBe(true);
      expect(auth.user()).toEqual(ADMIN);
    });

    it('still applies an earlier answer when the newer probe gets none', async () => {
      const { auth, earlier, later } = await twoInFlight();
      const [first, second] = http.match(ME_URL);

      second!.error(new ProgressEvent('network'));
      await later;
      first!.flush(null, { status: 401, statusText: 'Unauthorized' });
      await earlier;

      expect(auth.user()).toBeNull();
      expect(auth.reachable()).toBe(true);
    });

    it('does not let a probe that was in flight bring the session back after logout', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(ADMIN);
      await settle();
      const probe = auth.refresh();

      const logout = auth.logout();
      http
        .expectOne(`${environment.apiBaseUrl}/api/auth/logout`)
        .flush(null, { status: 500, statusText: 'Internal Server Error' });
      await logout;
      http.expectOne(ME_URL).flush(ADMIN);
      await probe;

      expect(auth.user()).toBeNull();
    });
  });

  describe('automatic login', () => {
    const unauthorized = { status: 401, statusText: 'Unauthorized' };
    /** The gateway's 401 body (AutoLoginHintFilter), with its autoLogin switch. */
    const body401 = (autoLogin: boolean) => ({
      statusCode: 401,
      message: 'No session cookie',
      error: 'Unauthorized',
      autoLogin,
    });

    /** Leaves this page and opens the app again in the same tab (sessionStorage stays). */
    function newPageLoad(): AuthService {
      http.verify();
      TestBed.resetTestingModule();
      configure();
      return TestBed.inject(AuthService);
    }

    it('sends the browser to the login exactly once, on the first 401', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(body401(true), unauthorized);
      await settle();

      expect(navigations).toEqual([LOGIN_URL]);
      expect(auth.loginView()).toEqual({ kind: 'redirecting' });
      expect(Number(sessionStorage.getItem(AUTO_LOGIN_AT_KEY))).toBeGreaterThan(0);

      // Later answers in the same page load never navigate again.
      const again = auth.refresh();
      http.expectOne(ME_URL).flush(body401(true), unauthorized);
      await again;
      expect(navigations).toEqual([LOGIN_URL]);
    });

    it('defaults to the automatic login when the 401 body is missing or not JSON', async () => {
      TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush('<html>Unauthorized</html>', unauthorized);
      await settle();

      expect(navigations).toEqual([LOGIN_URL]);
    });

    it('decides on the first usable answer, also after the gateway was unreachable', async () => {
      const auth = TestBed.inject(AuthService);
      refuse();
      await settle();
      expect(navigations).toEqual([]);
      expect(auth.loginView()).toEqual({ kind: 'hidden' });

      fireRetry();
      http.expectOne(ME_URL).flush(null, unauthorized);
      await settle();

      expect(navigations).toEqual([LOGIN_URL]);
    });

    it('keeps the manual overlay when the gateway switches autoLogin off', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(body401(false), unauthorized);
      await settle();

      expect(navigations).toEqual([]);
      expect(auth.loginView()).toEqual(manualView('required'));
      expect(sessionStorage.getItem(AUTO_LOGIN_AT_KEY)).toBeNull();
    });

    it('stays quiet when Keycloak is off (404) or a session exists', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(null, { status: 404, statusText: 'Not Found' });
      await settle();
      expect(auth.loginView()).toEqual({ kind: 'hidden' });

      const signedIn = newPageLoad();
      http.expectOne(ME_URL).flush(USER);
      await settle();
      expect(signedIn.loginView()).toEqual({ kind: 'hidden' });
      expect(navigations).toEqual([]);
    });

    describe('loop guard', () => {
      it('does not redirect again when the last automatic attempt was under 30 s ago', async () => {
        const first = TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();
        expect(first.loginView()).toEqual({ kind: 'redirecting' });

        // Back from Keycloak, still without a session (e.g. the cookie was dropped).
        const second = newPageLoad();
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();

        expect(navigations).toEqual([LOGIN_URL]);
        expect(second.loginView()).toEqual(manualView('loop'));
      });

      it('redirects again once the last attempt is 30 s or more ago', async () => {
        sessionStorage.setItem(AUTO_LOGIN_AT_KEY, String(Date.now() - 31_000));
        TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();

        expect(navigations).toEqual([LOGIN_URL]);
      });

      it('still makes one automatic attempt per page load when storage is blocked', async () => {
        pageStorage = () => {
          throw new DOMException('blocked', 'SecurityError');
        };
        const auth = TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();
        const again = auth.refresh();
        http.expectOne(ME_URL).flush(null, unauthorized);
        await again;

        expect(navigations).toEqual([LOGIN_URL]);
      });
    });

    it('clears the loop guard and the logout note once a session is there', async () => {
      sessionStorage.setItem(AUTO_LOGIN_AT_KEY, String(Date.now() - 1_000));
      sessionStorage.setItem(LOGGED_OUT_KEY, '1');
      TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(USER);
      await settle();

      expect(sessionStorage.getItem(AUTO_LOGIN_AT_KEY)).toBeNull();
      expect(sessionStorage.getItem(LOGGED_OUT_KEY)).toBeNull();
    });

    describe('logout', () => {
      it('notes the logout before leaving for Keycloak, and does not sign straight back in', async () => {
        const auth = TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(USER);
        await settle();
        let notedWhenLeaving: string | null = null;
        page.navigate = (url) => {
          notedWhenLeaving = sessionStorage.getItem(LOGGED_OUT_KEY);
          navigations.push(url);
        };

        try {
          const logout = auth.logout();
          http.expectOne(LOGOUT_URL).flush({ logoutUrl: 'https://kc.example/logout' });
          await logout;

          expect(navigations).toEqual(['https://kc.example/logout']);
          expect(notedWhenLeaving).toBe('1');
          expect(auth.loginView()).toEqual(manualView('logged-out'));

          // Keycloak sends the browser back to the app.
          const back = newPageLoad();
          http.expectOne(ME_URL).flush(null, unauthorized);
          await settle();

          expect(navigations).toEqual(['https://kc.example/logout']);
          expect(back.loginView()).toEqual(manualView('logged-out'));

          // A deliberate login drops the note and goes.
          back.login();
          expect(sessionStorage.getItem(LOGGED_OUT_KEY)).toBeNull();
          expect(navigations).toEqual(['https://kc.example/logout', LOGIN_URL]);
        } finally {
          page.navigate = (url) => navigations.push(url);
        }
      });
    });

    describe('?auth_error= from the callback', () => {
      it('takes the code off the URL at start-up and shows its text instead of redirecting', async () => {
        pageUrl = 'https://127.0.0.1:4200/?auth_error=forbidden&keep=1#x';
        const auth = TestBed.inject(AuthService);

        // Gone before the first probe answers.
        expect(replacedUrls).toEqual(['/?keep=1#x']);

        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();

        expect(navigations).toEqual([]);
        expect(auth.loginView()).toEqual(manualView('forbidden'));
      });

      it('shows auth_error=cancelled as a cancelled login', async () => {
        pageUrl = 'https://127.0.0.1:4200/?auth_error=cancelled';
        const auth = TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();

        expect(navigations).toEqual([]);
        expect(auth.loginView()).toEqual(manualView('cancelled'));
      });

      const failedCodes = ['failed', 'unexpected'];
      it.each(failedCodes)('shows auth_error=%s as a failed login', async (code) => {
        pageUrl = `https://127.0.0.1:4200/?auth_error=${code}`;
        const auth = TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(null, unauthorized);
        await settle();

        expect(replacedUrls).toEqual(['/']);
        expect(navigations).toEqual([]);
        expect(auth.loginView()).toEqual(manualView('failed'));
      });

      it('leaves the URL alone without the parameter', () => {
        pageUrl = 'https://127.0.0.1:4200/?q=1';
        TestBed.inject(AuthService);
        http.expectOne(ME_URL).flush(USER);

        expect(replacedUrls).toEqual([]);
      });
    });

    it('asks for a manual login when the session ends later, never redirecting mid-session', async () => {
      const auth = TestBed.inject(AuthService);
      http.expectOne(ME_URL).flush(USER);
      await settle();

      const later = auth.refresh();
      http.expectOne(ME_URL).flush(body401(true), unauthorized);
      await later;

      expect(navigations).toEqual([]);
      expect(auth.loginView()).toEqual(manualView('expired'));
    });
  });
});
