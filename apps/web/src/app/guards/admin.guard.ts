/**
 * adminGuard — FE UX gate for the /admin section.
 *
 * Lets the /admin routes match only when the BFF session (/api/auth/me)
 * belongs to the configured adminGroup (identity.keycloak.adminGroup);
 * everybody else is redirected to the chat. Used as canMatch, so the admin
 * chunk is never downloaded for them;
 * the router runs it on every /admin/* navigation, including each switch
 * between the admin tabs. The gateway throttles /api/auth/me per user, so
 * the guard reuses a session answer from the last minute (or joins the
 * start-up probe still in flight) instead of asking again every time. When
 * a new probe gets no usable answer (429, 5xx, gateway unreachable), the
 * last known session decides; without one, the visitor goes to the chat.
 * This is a convenience gate only — the NestJS RoleGuard on
 * /api/digest-admin/** is the authoritative authorization boundary.
 */

import { inject } from '@angular/core';
import { Router, type CanMatchFn } from '@angular/router';

import { AuthService } from '../services/auth.service';

/** How old a session answer the guard takes as it is. */
export const ADMIN_GUARD_REUSE_MS = 60_000;

export const adminGuard: CanMatchFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.refresh({ maxAgeMs: ADMIN_GUARD_REUSE_MS });
  return user?.admin === true ? true : router.createUrlTree(['/']);
};
