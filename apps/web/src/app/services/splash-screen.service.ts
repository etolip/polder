/**
 * Start-up splash controller.
 *
 * The splash itself is static markup + inline CSS in `index.html`, so it is
 * painted before the JS bundle arrives. This service only takes it down:
 * `hide()` fades it out, reveals the app underneath and removes the element.
 *
 * `provideSplashScreen()` decides *when*: once the first navigation has
 * settled (end, error, or a cancel that no other navigation follows) AND the
 * initial `/api/auth/me` probe of `AuthService` has finished, so the first
 * screen appears with its final login state instead of flashing the chat
 * before the login overlay. A safety timeout hides it regardless, so a hung
 * request never traps the user behind the splash.
 */

import {
  DOCUMENT,
  DestroyRef,
  type EnvironmentProviders,
  Injector,
  Service,
  afterNextRender,
  inject,
  provideAppInitializer,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  type Event,
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  ROUTES,
  Router,
} from '@angular/router';
import { Observable, filter, forkJoin, race, take, timer } from 'rxjs';

import { AuthService } from './auth.service';

/** Keep in sync with the `#splash-screen` opacity transition in `index.html`. */
export const FADE_OUT_MS = 200;

/** Default safety net for `provideSplashScreen()`. */
export const SPLASH_MAX_WAIT_MS = 4000;

export interface SplashScreenOptions {
  /** Hide the splash after this many ms even if navigation or auth never settle. */
  maxWaitMs?: number;
}

@Service()
export class SplashScreenService {
  private readonly document = inject(DOCUMENT);
  private hidden = false;

  /**
   * Fades the splash out, reveals the app and removes the element once the
   * fade has finished. Idempotent, and safe when no splash is present.
   */
  hide(): void {
    if (this.hidden) {
      return;
    }
    this.hidden = true;
    this.document.body.classList.remove('splash-active');
    const splash = this.document.getElementById('splash-screen');
    if (!splash) {
      return;
    }
    splash.classList.add('loaded');
    setTimeout(() => splash.remove(), FADE_OUT_MS);
  }
}

/**
 * True once a navigation is over for good. A cancel only counts when no
 * other navigation follows it: after a guard redirect (e.g. `/admin` for a
 * non-admin) or a newer navigation, the router goes on to the next URL, and
 * revealing the app before that one has loaded its route shows a blank page.
 */
function isSettledNavigation(event: Event): boolean {
  if (event instanceof NavigationCancel) {
    return (
      event.code !== NavigationCancellationCode.Redirect &&
      event.code !== NavigationCancellationCode.SupersededByNewNavigation
    );
  }
  return event instanceof NavigationEnd || event instanceof NavigationError;
}

/** Emits once after the next render; stands in for navigation without a router. */
function firstRender(injector: Injector): Observable<void> {
  return new Observable<void>((subscriber) => {
    const ref = afterNextRender(
      () => {
        subscriber.next();
        subscriber.complete();
      },
      { injector },
    );
    return () => ref.destroy();
  });
}

/**
 * Registers the splash hand-off: hide once the first navigation has settled
 * and the initial auth probe has finished, or after `maxWaitMs` (default
 * 4 s), whichever comes first. An error or a rejecting guard counts as
 * settled: a stuck splash would only hide the failure. A redirect does not:
 * the splash stays up until the navigation it leads to has settled. Without
 * a router configuration, the first render stands in for the navigation.
 */
export function provideSplashScreen(options: SplashScreenOptions = {}): EnvironmentProviders {
  const maxWaitMs = options.maxWaitMs ?? SPLASH_MAX_WAIT_MS;
  return provideAppInitializer(() => {
    const splash = inject(SplashScreenService);
    const injector = inject(Injector);
    const destroyRef = inject(DestroyRef);
    // Router is providedIn 'root', so it always resolves; ROUTES only exists
    // when provideRouter() (or RouterModule) is actually configured.
    const hasRouter = inject(ROUTES, { optional: true }) !== null;
    // Injecting AuthService starts its /me probe right away, in parallel
    // with the lazy route chunk.
    const auth = inject(AuthService);

    const firstScreen$ = hasRouter
      ? inject(Router).events.pipe(filter(isSettledNavigation), take(1))
      : firstRender(injector);
    const authProbed$ = toObservable(auth.initialized, { injector }).pipe(filter(Boolean), take(1));

    race(forkJoin([firstScreen$, authProbed$]), timer(maxWaitMs))
      // Tearing the app down (or a TestBed reset) also cancels the timer.
      .pipe(take(1), takeUntilDestroyed(destroyRef))
      .subscribe(() => splash.hide());
  });
}
