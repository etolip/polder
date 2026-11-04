/**
 * How the web app talks to the Polder gateway: one place for what every
 * API request carries.
 *
 *   - `X-Request-ID` — a fresh uuid v4 per call, so a request can be traced
 *     end-to-end across web -> api -> fusion-service -> Python agents. The
 *     gateway echoes it back via `meta.requestId` on `/api/ask`.
 *   - `X-User-Id` — the browser's user id once known ({@link CURRENT_USER_ID}),
 *     so the gateway can re-establish its identity cookie when the cookie has
 *     been cleared but localStorage still holds the UUID.
 *   - credentials — the identity cookie and the Keycloak session cookie. The
 *     gateway listens on another origin (port 3000) than the app, so cookies
 *     only travel with `withCredentials` / `credentials: 'include'`.
 *
 * Only requests to `environment.apiBaseUrl` get these; anything else passes
 * through untouched, so the identity never leaks to another host.
 *
 *   - {@link apiInterceptor} does this for HttpClient (see `app.config.ts`).
 *   - {@link injectApiFetch} does the same for the raw `fetch()` paths: the
 *     SSE streams, the document upload and the pollers.
 */

import type { HttpInterceptorFn } from '@angular/common/http';
import { inject, untracked } from '@angular/core';

import { environment } from '../../environments/environment';
import { CURRENT_USER_ID } from '../services/identity.service';

const REQUEST_ID_HEADER = 'X-Request-ID';
const USER_ID_HEADER = 'X-User-Id';

/** `fetch()` for the gateway, returned by {@link injectApiFetch}. */
export type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Adds the gateway headers and credentials to HttpClient requests for the
 * API. A request id the caller already set is kept.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiUrl(req.url)) {
    return next(req);
  }
  const setHeaders: Record<string, string> = {};
  if (!req.headers.has(REQUEST_ID_HEADER)) {
    setHeaders[REQUEST_ID_HEADER] = newRequestId();
  }
  const userId = untracked(inject(CURRENT_USER_ID));
  if (userId && !req.headers.has(USER_ID_HEADER)) {
    setHeaders[USER_ID_HEADER] = userId;
  }
  return next(req.clone({ setHeaders, withCredentials: true }));
};

/**
 * Returns a `fetch()` that sends the same headers and credentials as
 * {@link apiInterceptor}; the caller's own headers (e.g. `Accept`) are kept.
 * Call it in an injection context, e.g. a field initializer; the returned
 * function can be called anywhere and reads the user id at call time.
 */
export function injectApiFetch(): ApiFetch {
  const userId = inject(CURRENT_USER_ID);
  return (url, init = {}) => {
    if (!isApiUrl(url)) {
      return fetch(url, init);
    }
    const headers = new Headers(init.headers);
    if (!headers.has(REQUEST_ID_HEADER)) {
      headers.set(REQUEST_ID_HEADER, newRequestId());
    }
    const id = untracked(userId);
    if (id && !headers.has(USER_ID_HEADER)) {
      headers.set(USER_ID_HEADER, id);
    }
    return fetch(url, { ...init, headers, credentials: 'include' });
  };
}

/** True for the gateway itself — not for a host that merely starts alike. */
function isApiUrl(url: string): boolean {
  const base = environment.apiBaseUrl;
  return url === base || url.startsWith(`${base}/`);
}

function newRequestId(): string {
  // crypto.randomUUID is available in all evergreen browsers + Node 22.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback — should not be hit in supported runtimes.
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
