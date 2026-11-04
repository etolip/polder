/**
 * Connectivity health monitor.
 *
 * Polls `GET /healthz` every 10 seconds while the tab is visible (Page
 * Visibility API). Pauses while the tab is hidden so we do not burn cycles
 * on a backgrounded tab. The `online` signal flips to `false` whenever a
 * fetch rejects (TypeError = offline) or returns a 5xx; flips back to `true`
 * on the next successful response.
 *
 * The polling cadence is intentionally a constant — there is no exponential
 * backoff: failure-mode UX uses the sticky banner with auto-retry copy, and
 * we want recovery to be observed within a predictable 10s window.
 *
 * The service is signal-based (no rxjs subjects), so consumers can react via
 * `effect()` or template bindings. The class is a root `@Service()` and
 * self-bootstraps in its constructor — injecting the service anywhere in the
 * app activates the poller.
 *
 * When a probe reaches the gateway after the poll found it down, the
 * comeback is counted in GATEWAY_RECONNECTS (`gateway-reconnect.util.ts`);
 * the data services that could not load while it was down load again then.
 */

import { DOCUMENT, OnDestroy, Service, computed, inject, signal } from '@angular/core';

import { environment } from '../../environments/environment';
import { injectApiFetch } from '../http/api-transport';
import { GATEWAY_RECONNECTS } from './gateway-reconnect.util';

/** Polling interval — kept in code (not config.yaml) because it is a UI concern. */
const POLL_INTERVAL_MS = 10_000;

@Service()
export class ConnectivityService implements OnDestroy {
  private readonly doc = inject(DOCUMENT);
  private readonly apiFetch = injectApiFetch();
  private readonly reconnects = inject(GATEWAY_RECONNECTS);

  private readonly _online = signal<boolean>(true);
  /** True when at least one healthz probe has resolved (good or bad). */
  private readonly _probed = signal<boolean>(false);

  readonly online = this._online.asReadonly();
  readonly probed = this._probed.asReadonly();

  /**
   * Convenience: true when the user is currently considered offline AND we
   * have actually probed at least once. Avoids flashing a banner on the very
   * first paint before the first probe completes.
   */
  readonly showOfflineBanner = computed(() => this._probed() && !this._online());

  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly visibilityListener: () => void;

  constructor() {
    this.visibilityListener = () => this.onVisibilityChange();
    this.doc.addEventListener('visibilitychange', this.visibilityListener);
    // Fire one probe immediately so the signal isn't stale on bootstrap.
    void this.probeOnce();
    this.scheduleNext();
  }

  ngOnDestroy(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.doc.removeEventListener('visibilitychange', this.visibilityListener);
  }

  /**
   * Run a single probe immediately, outside the polling loop. Used by the
   * banner's "Try again" affordance and by tests.
   */
  async probeOnce(): Promise<void> {
    let up: boolean;
    try {
      const res = await this.apiFetch(`${environment.apiBaseUrl}/healthz`, {
        method: 'GET',
        // No-store keeps stale responses out of the loop.
        cache: 'no-store',
      });
      // 5xx = backend up but unhealthy → still treat as offline for the user.
      up = res.ok;
    } catch {
      // TypeError on network failure / DNS / connection refused.
      up = false;
    }
    // Judged when the answer is in, so two overlapping probes (the poll and
    // "Retry now") count one comeback, not two.
    const cameBack = up && this._probed() && !this._online();
    this._probed.set(true);
    this._online.set(up);
    if (cameBack) {
      this.reconnects.update((n) => n + 1);
    }
  }

  /** Test seam: pause/resume polling without depending on document hidden state. */
  pause(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Test seam: resume the polling loop. */
  resume(): void {
    if (this.timer) {
      return;
    }
    this.scheduleNext();
  }

  private onVisibilityChange(): void {
    if (this.doc.hidden) {
      this.pause();
    } else {
      // Re-probe immediately on focus so the user sees fresh state.
      void this.probeOnce();
      this.resume();
    }
  }

  private scheduleNext(): void {
    if (this.doc.hidden) {
      return;
    }
    this.timer = setTimeout(() => {
      void this.probeOnce().finally(() => {
        this.timer = null;
        this.scheduleNext();
      });
    }, POLL_INTERVAL_MS);
  }
}
