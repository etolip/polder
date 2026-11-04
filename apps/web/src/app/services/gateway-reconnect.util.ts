/**
 * Gateway comebacks, for the data services that load once at start-up.
 *
 * {@link ConnectivityService} counts in {@link GATEWAY_RECONNECTS} each time
 * a /healthz probe reaches the gateway after the poll found it down; the
 * services that could not load while it was down follow the count with
 * {@link onGatewayReconnect} and load again, once per comeback.
 *
 * Kept apart from ConnectivityService (like CURRENT_USER_ID in
 * `identity.service.ts`): following the count does not start the poller,
 * and this module imports nothing of the app, so the identity service can
 * use it without an import cycle through the API transport.
 */

import {
  InjectionToken,
  type WritableSignal,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';

/** How often the gateway came back; only ConnectivityService writes it. */
export const GATEWAY_RECONNECTS = new InjectionToken<WritableSignal<number>>('GATEWAY_RECONNECTS', {
  providedIn: 'root',
  factory: () => signal(0),
});

/**
 * Runs `reload` once each time the gateway comes back after an outage the
 * connectivity poll saw. Call it from an injection context, e.g. a service
 * constructor. `reload` runs untracked and should only fetch what failed
 * while the gateway was down, so a comeback never repeats a request that
 * already succeeded.
 */
export function onGatewayReconnect(reload: () => void): void {
  const reconnects = inject(GATEWAY_RECONNECTS);
  let seen = untracked(reconnects);
  effect(() => {
    const count = reconnects();
    if (count !== seen) {
      seen = count;
      untracked(reload);
    }
  });
}
