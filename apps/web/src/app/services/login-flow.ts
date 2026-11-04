/**
 * Login flow decisions for the OIDC BFF (automatic SSO login).
 *
 * An identity provider with single sign-on (for example Kerberos/SPNEGO)
 * signs users in without a prompt, so on the first definitive "no session"
 * answer of a page load the app sends the browser to /api/auth/login by
 * itself. Safety nets keep that from turning
 * into a redirect loop or from surprising the user:
 *
 *   - loop guard: the time of the automatic attempt is kept in
 *     sessionStorage; still signed out on the next load within 30 s →
 *     no second attempt, a manual button instead;
 *   - after a logout the app does not sign straight back in;
 *   - `?auth_error=<code>` from a failed callback is shown as a fixed text
 *     (forbidden, failed or cancelled);
 *   - a 403 `group_required` from /api/auth/me (signed in, but not in the
 *     required group) shows "no access" instead of a login;
 *   - a session that ends later in the page load never triggers a redirect
 *     (a half-typed question would be lost), only the manual overlay;
 *   - identity.keycloak.autoLogin: false (reported in the 401 body of
 *     /api/auth/me) keeps the manual overlay.
 *
 * `decideLoginView()` is pure; the storage and URL helpers swallow browser
 * errors (private mode, blocked storage) and then behave as if nothing was
 * stored. `AUTH_BROWSER` is the one seam to the page (navigation, storage,
 * URL) so tests can stand in for it.
 */

import { DOCUMENT, InjectionToken, inject } from '@angular/core';

/** An automatic attempt this recent (either side of now) blocks the next one. */
export const AUTO_LOGIN_LOOP_GUARD_MS = 30_000;
/** sessionStorage key: epoch ms of the last automatic login attempt in this tab. */
export const AUTO_LOGIN_AT_KEY = 'polder.auth.autoLoginAt';
/** sessionStorage key: set by logout(), cleared by a deliberate login or a session. */
export const LOGGED_OUT_KEY = 'polder.auth.loggedOut';
/** Query parameter the API's /api/auth/callback puts on the web app URL after a failure. */
export const AUTH_ERROR_PARAM = 'auth_error';

/**
 * Why the overlay asks for a manual login: `forbidden`, `failed` and
 * `cancelled` come from the sign-in callback (`?auth_error=`), `forbidden`
 * also from a 403 `group_required`; `expired` and `outdated` from a 401 later
 * in the page load (`session_outdated`: the access settings changed).
 */
export type LoginReason =
  | 'loop'
  | 'logged-out'
  | 'forbidden'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'outdated'
  | 'required';

/** What the login overlay shows. */
export type LoginView =
  { kind: 'hidden' } | { kind: 'redirecting' } | { kind: 'manual'; reason: LoginReason };

export const HIDDEN_VIEW: LoginView = { kind: 'hidden' };
export const REDIRECTING_VIEW: LoginView = { kind: 'redirecting' };

export function manualView(reason: LoginReason): LoginView {
  return { kind: 'manual', reason };
}

/** What this tab remembers across page loads (sessionStorage). */
export interface LoginMarks {
  /** Epoch ms of the last automatic login attempt; null when none (or unreadable). */
  lastAutoLoginAt: number | null;
  /** The user logged out in this tab and has not logged in since. */
  loggedOut: boolean;
}

export const NO_LOGIN_MARKS: LoginMarks = { lastAutoLoginAt: null, loggedOut: false };

export interface LoginDecisionInput {
  /** This is the first usable /api/auth/me answer of the page load. */
  firstAnswer: boolean;
  /** The answer carried a session. */
  hasSession: boolean;
  /** Keycloak is enabled on the gateway (a session, 401 or 403 — not 404). */
  enabled: boolean;
  /** The gateway gave a usable answer. */
  reachable: boolean;
  /** identity.keycloak.autoLogin from the 401 body; true when absent. */
  autoLogin: boolean;
  /** The `code` of a 401/403 answer (AuthErrorCode), null when absent. */
  code?: string | null;
  /** Stored marks (first answer only; later answers ignore them). */
  marks: LoginMarks;
  /** Raw `auth_error` value taken off the URL at start-up, null when absent. Never rendered. */
  authError: string | null;
  /** The view before this answer. */
  previous: LoginView;
  /** Epoch ms now. */
  now: number;
}

/**
 * The login view for a usable /api/auth/me answer.
 *
 * A 403 `group_required` → "no access", on any answer. Otherwise, first
 * answer of the page load, sign-in on, reachable, no session — in this
 * order: a callback error → its text; logged out → "signed out"; autoLogin
 * off → the plain manual overlay; an automatic attempt < 30 s ago → "could
 * not sign you in automatically"; otherwise → redirect.
 *
 * Any later answer without a session keeps what is on screen, or — when
 * nothing was (the user had a session) — asks for a manual login because the
 * session expired (or, with `session_outdated`, the access settings
 * changed). It never redirects.
 */
export function decideLoginView(input: LoginDecisionInput): LoginView {
  if (!input.enabled || input.hasSession) {
    return HIDDEN_VIEW;
  }
  if (input.code === 'group_required') {
    return manualView('forbidden');
  }
  if (!input.firstAnswer) {
    if (input.previous.kind !== 'hidden') {
      return input.previous;
    }
    return manualView(input.code === 'session_outdated' ? 'outdated' : 'expired');
  }
  if (!input.reachable) {
    return HIDDEN_VIEW;
  }
  const callbackError = authErrorReason(input.authError);
  if (callbackError) {
    return manualView(callbackError);
  }
  if (input.marks.loggedOut) {
    return manualView('logged-out');
  }
  if (!input.autoLogin) {
    return manualView('required');
  }
  if (isRecentAttempt(input.marks.lastAutoLoginAt, input.now)) {
    return manualView('loop');
  }
  return REDIRECTING_VIEW;
}

/**
 * Maps the raw `auth_error` value (AuthCallbackError) to a reason:
 * `forbidden` and `cancelled` keep their meaning, everything else (failed,
 * unknown, empty) is a failed login. null when there was no parameter.
 */
export function authErrorReason(raw: string | null): 'forbidden' | 'failed' | 'cancelled' | null {
  if (raw === null) {
    return null;
  }
  return raw === 'forbidden' || raw === 'cancelled' ? raw : 'failed';
}

/** Within the loop-guard window; a time ahead of the clock (set back since) counts too. */
function isRecentAttempt(at: number | null, now: number): boolean {
  if (at === null) {
    return false;
  }
  const age = now - at;
  return age < AUTO_LOGIN_LOOP_GUARD_MS && age > -AUTO_LOGIN_LOOP_GUARD_MS;
}

// ---------------------------------------------------------------- browser seam

/** The parts of the page the login flow touches. */
export interface AuthBrowser {
  /** Full-page navigation (login, Keycloak end-session). */
  navigate(url: string): void;
  /** The tab's sessionStorage; may be null or throw when the browser blocks it. */
  storage(): Storage | null;
  /** The page URL as it is now. */
  currentUrl(): string;
  /** Replaces the page URL without navigating (history.replaceState). */
  replaceUrl(url: string): void;
}

export const AUTH_BROWSER = new InjectionToken<AuthBrowser>('AUTH_BROWSER', {
  providedIn: 'root',
  factory: (): AuthBrowser => {
    const view = inject(DOCUMENT).defaultView;
    return {
      navigate: (url) => view?.location.assign(url),
      storage: () => view?.sessionStorage ?? null,
      currentUrl: () => view?.location.href ?? '',
      // Keep history.state: the router stores its navigation id there.
      replaceUrl: (url) => view?.history.replaceState(view.history.state, '', url),
    };
  },
});

/** Runs `fn` against the tab's storage; storage that is missing or throws counts as absent. */
function withStorage<T>(browser: AuthBrowser, fallback: T, fn: (storage: Storage) => T): T {
  try {
    const storage = browser.storage();
    return storage ? fn(storage) : fallback;
  } catch {
    return fallback;
  }
}

export function readLoginMarks(browser: AuthBrowser): LoginMarks {
  return withStorage(browser, NO_LOGIN_MARKS, (storage) => {
    const raw = storage.getItem(AUTO_LOGIN_AT_KEY);
    const at = raw === null ? Number.NaN : Number(raw);
    return {
      lastAutoLoginAt: Number.isFinite(at) ? at : null,
      loggedOut: storage.getItem(LOGGED_OUT_KEY) !== null,
    };
  });
}

export function markAutoLoginAttempt(browser: AuthBrowser, now: number): void {
  withStorage(browser, undefined, (storage) => storage.setItem(AUTO_LOGIN_AT_KEY, String(now)));
}

export function markLoggedOut(browser: AuthBrowser): void {
  withStorage(browser, undefined, (storage) => storage.setItem(LOGGED_OUT_KEY, '1'));
}

export function clearLoggedOut(browser: AuthBrowser): void {
  withStorage(browser, undefined, (storage) => storage.removeItem(LOGGED_OUT_KEY));
}

/** A session is back: the loop guard and the logged-out note have done their job. */
export function clearLoginMarks(browser: AuthBrowser): void {
  withStorage(browser, undefined, (storage) => {
    storage.removeItem(AUTO_LOGIN_AT_KEY);
    storage.removeItem(LOGGED_OUT_KEY);
  });
}

/**
 * Reads `auth_error` off the page URL and removes it right away (other query
 * parameters, the path and the hash stay), so a reload or a shared link does
 * not show the error again. Returns the raw value — for authErrorReason()
 * only, never for display — or null when the parameter is absent.
 */
export function takeAuthErrorParam(browser: AuthBrowser): string | null {
  let url: URL;
  try {
    url = new URL(browser.currentUrl());
  } catch {
    return null;
  }
  if (!url.searchParams.has(AUTH_ERROR_PARAM)) {
    return null;
  }
  const raw = url.searchParams.get(AUTH_ERROR_PARAM) ?? '';
  url.searchParams.delete(AUTH_ERROR_PARAM);
  try {
    browser.replaceUrl(url.pathname + url.search + url.hash);
  } catch {
    // The code has been read; a URL that keeps it only matters on a reload.
  }
  return raw;
}
