/**
 * Identity service — dual-bound user-id (cookie + localStorage backup).
 *
 * On bootstrap the service calls `GET /api/whoami`. The BE may already know
 * the caller via its identity cookie; if not, it mints a fresh UUID and sets
 * the cookie. We mirror that UUID into localStorage under
 * `polder.uid` so the identity survives a cookie-clear, and we send the
 * value back on every API call as the `X-User-Id` header so the BE can
 * re-establish the cookie when it is missing.
 *
 * The header injection lives in the API transport (`http/api-transport.ts`),
 * which reads the id from {@link CURRENT_USER_ID}. The whoami call itself
 * goes through that transport too, so after a cookie-clear the BE restores
 * the stored identity instead of minting a new one.
 *
 * A whoami call that failed (the gateway was down at start-up) is repeated
 * once when the gateway comes back after an outage the connectivity poll
 * saw.
 */

import { InjectionToken, Service, type WritableSignal, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { WhoAmIResponse } from '@polder-ai/shared-types';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../environments/environment';
import { onGatewayReconnect } from './gateway-reconnect.util';

const STORAGE_KEY = 'polder.uid';

/**
 * The browser's user id, held apart from {@link IdentityService} so the API
 * transport can read it without depending on that service: IdentityService's
 * own whoami request passes through the transport, which would otherwise be
 * a circular dependency. Seeded from localStorage, so even the first request
 * carries the id; only IdentityService writes it.
 */
export const CURRENT_USER_ID = new InjectionToken<WritableSignal<string | null>>(
  'CURRENT_USER_ID',
  { providedIn: 'root', factory: () => signal(readStoredUserId()) },
);

@Service()
export class IdentityService {
  private readonly http = inject(HttpClient);
  private readonly _userId = inject(CURRENT_USER_ID);
  private bootstrapPromise: Promise<string | null> | null = null;
  /** True when the last whoami call failed; a gateway comeback asks again. */
  private failed = false;

  /**
   * Currently known user-id: the localStorage copy right away, the BE's
   * answer once bootstrap resolves, or null when neither is known.
   */
  readonly userId = this._userId.asReadonly();

  constructor() {
    // Fire-and-forget the whoami round-trip. Failures are non-fatal — we keep
    // whatever we read from localStorage and let subsequent calls retry the
    // identity bootstrap implicitly via the X-User-Id header.
    void this.bootstrap();
    // Started while the gateway was down: once it is back, ask whoami once
    // more, so the identity cookie is set without a page reload.
    onGatewayReconnect(() => {
      if (this.failed) {
        this.failed = false;
        this.bootstrapPromise = null;
        void this.bootstrap();
      }
    });
  }

  /**
   * Triggers the whoami round-trip if it has not yet been started, and
   * resolves with the user-id (or null if even the bootstrap fails). Idempotent.
   */
  bootstrap(): Promise<string | null> {
    if (!this.bootstrapPromise) {
      this.bootstrapPromise = this.runBootstrap();
    }
    return this.bootstrapPromise;
  }

  private async runBootstrap(): Promise<string | null> {
    try {
      const res = await firstValueFrom(
        this.http.get<WhoAmIResponse>(`${environment.apiBaseUrl}/api/whoami`),
      );
      const id = res?.userId ?? null;
      if (id) {
        this._userId.set(id);
        writeStoredUserId(id);
      }
      return id;
    } catch (err) {
      // Cookie may not yet be set; the next API call will still send the
      // localStorage-backed X-User-Id (if any) and the BE re-establishes the
      // cookie. We deliberately swallow this error to avoid blocking app boot.
      this.failed = true;
      console.warn('[identity] whoami bootstrap failed:', err);
      return this._userId();
    }
  }
}

function readStoredUserId(): string | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && raw.length > 0) {
      return raw;
    }
  } catch {
    // localStorage may be unavailable (private mode, sandboxed iframe).
  }
  return null;
}

function writeStoredUserId(value: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Non-fatal — the cookie remains the primary identity carrier.
  }
}
