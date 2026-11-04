/**
 * Unit tests for `SplashScreenService` and `provideSplashScreen()`.
 *
 * Covers:
 *   - `hide()`: reveals the app, fades the splash out, removes it after
 *     FADE_OUT_MS, and is idempotent / safe without a splash element.
 *   - the hand-off timing (decision B7): the splash stays up until the first
 *     navigation has settled AND the initial auth probe has finished, in
 *     either order. An error or a rejecting guard counts as settled; a guard
 *     redirect or a superseded navigation does not, because the router goes
 *     on to the next URL.
 *   - the safety timeout.
 *   - the no-router fallback (first render stands in for navigation).
 *
 * Runs on Vitest's fake timers, so the timing checks hold on a busy machine.
 */

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type Event,
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  ROUTES,
  Router,
} from '@angular/router';
import { Subject } from 'rxjs';

import { AuthService } from './auth.service';
import {
  FADE_OUT_MS,
  SplashScreenService,
  type SplashScreenOptions,
  provideSplashScreen,
} from './splash-screen.service';

describe('SplashScreenService', () => {
  const doc = document;

  const splashElement = (): HTMLElement | null => doc.getElementById('splash-screen');
  const isFading = (): boolean => splashElement()?.classList.contains('loaded') === true;
  const isAppHidden = (): boolean => doc.body.classList.contains('splash-active');

  beforeEach(() => {
    vi.useFakeTimers();
    const splash = doc.createElement('div');
    splash.id = 'splash-screen';
    doc.body.appendChild(splash);
    doc.body.classList.add('splash-active');
  });

  afterEach(() => {
    vi.useRealTimers();
    splashElement()?.remove();
    doc.body.classList.remove('splash-active');
  });

  describe('hide()', () => {
    it('reveals the app and fades the splash out before removing it', () => {
      TestBed.inject(SplashScreenService).hide();

      expect(isAppHidden()).toBe(false);
      expect(isFading()).toBe(true);

      vi.advanceTimersByTime(FADE_OUT_MS - 1);
      expect(splashElement()).not.toBeNull();
      vi.advanceTimersByTime(1);
      expect(splashElement()).toBeNull();
    });

    it('is a no-op when the splash is already gone', () => {
      splashElement()?.remove();

      expect(() => TestBed.inject(SplashScreenService).hide()).not.toThrow();
      expect(isAppHidden()).toBe(false);
    });

    it('is idempotent', () => {
      const splash = TestBed.inject(SplashScreenService);
      splash.hide();
      // Something re-marks the body after the first hide; a second call
      // must not act again.
      doc.body.classList.add('splash-active');

      expect(() => splash.hide()).not.toThrow();
      expect(isAppHidden()).toBe(true);

      vi.advanceTimersByTime(FADE_OUT_MS);
      expect(splashElement()).toBeNull();
    });
  });

  describe('provideSplashScreen()', () => {
    let events: Subject<Event>;
    const authInitialized = signal(false);

    /** Configures the app initializer with stubbed router + auth and runs it. */
    function setup(options?: SplashScreenOptions, withRouter = true): void {
      events = new Subject<Event>();
      authInitialized.set(false);
      TestBed.configureTestingModule({
        providers: [
          provideSplashScreen(options),
          { provide: AuthService, useValue: { initialized: authInitialized.asReadonly() } },
          // ROUTES marks the router as configured; only its events are used.
          ...(withRouter
            ? [
                { provide: ROUTES, multi: true, useValue: [] },
                { provide: Router, useValue: { events } },
              ]
            : []),
        ],
      });
      // First inject creates the test module, which runs app initializers.
      TestBed.inject(SplashScreenService);
    }

    /** Settles the auth probe and flushes the signal → observable bridge. */
    function finishAuthProbe(): void {
      authInitialized.set(true);
      TestBed.tick();
    }

    function cancel(id: number, url: string, code: NavigationCancellationCode): NavigationCancel {
      return new NavigationCancel(id, url, '', code);
    }

    it('keeps the splash up while the initial navigation is in flight', () => {
      setup();
      finishAuthProbe();
      events.next(new NavigationStart(1, '/'));

      expect(isFading()).toBe(false);
      expect(isAppHidden()).toBe(true);
    });

    it('keeps the splash up while the auth probe is pending', () => {
      setup();
      events.next(new NavigationEnd(1, '/', '/'));
      TestBed.tick();

      expect(isFading()).toBe(false);
    });

    it('hides once the navigation has ended and the auth probe has settled', () => {
      setup();
      events.next(new NavigationEnd(1, '/', '/'));
      finishAuthProbe();

      expect(isFading()).toBe(true);
      expect(isAppHidden()).toBe(false);
    });

    it('hides when the auth probe settles before the navigation ends', () => {
      setup();
      finishAuthProbe();
      expect(isFading()).toBe(false);

      events.next(new NavigationEnd(1, '/', '/'));

      expect(isFading()).toBe(true);
    });

    it('hides when the initial navigation fails', () => {
      setup();
      finishAuthProbe();
      events.next(new NavigationError(1, '/', new Error('guard failed')));

      expect(isFading()).toBe(true);
    });

    it('hides when a guard rejects the initial navigation', () => {
      setup();
      finishAuthProbe();
      events.next(cancel(1, '/', NavigationCancellationCode.GuardRejected));

      expect(isFading()).toBe(true);
    });

    it('keeps the splash up through a guard redirect until the redirected navigation ends', () => {
      setup();
      finishAuthProbe();
      // /admin for a non-admin: canMatch redirects to the chat.
      events.next(new NavigationStart(1, '/admin'));
      events.next(cancel(1, '/admin', NavigationCancellationCode.Redirect));
      events.next(new NavigationStart(2, '/'));

      expect(isFading()).toBe(false);
      expect(isAppHidden()).toBe(true);

      events.next(new NavigationEnd(2, '/', '/'));

      expect(isFading()).toBe(true);
      expect(isAppHidden()).toBe(false);
    });

    it('waits for the auth probe after a redirected navigation has ended', () => {
      setup();
      events.next(cancel(1, '/admin', NavigationCancellationCode.Redirect));
      events.next(new NavigationEnd(2, '/', '/'));
      TestBed.tick();
      expect(isFading()).toBe(false);

      finishAuthProbe();

      expect(isFading()).toBe(true);
    });

    it('keeps the splash up when a newer navigation supersedes the first one', () => {
      setup();
      finishAuthProbe();
      events.next(cancel(1, '/', NavigationCancellationCode.SupersededByNewNavigation));

      expect(isFading()).toBe(false);

      events.next(new NavigationEnd(2, '/admin', '/admin'));

      expect(isFading()).toBe(true);
    });

    it('hides after the safety timeout when nothing settles', () => {
      setup({ maxWaitMs: 1000 });

      vi.advanceTimersByTime(999);
      expect(isFading()).toBe(false);

      vi.advanceTimersByTime(1);
      expect(isFading()).toBe(true);
      expect(isAppHidden()).toBe(false);
    });

    it('hides after the safety timeout when a redirect never leads anywhere', () => {
      setup({ maxWaitMs: 1000 });
      finishAuthProbe();
      events.next(cancel(1, '/admin', NavigationCancellationCode.Redirect));

      vi.advanceTimersByTime(999);
      expect(isFading()).toBe(false);

      vi.advanceTimersByTime(1);
      expect(isFading()).toBe(true);
    });

    it('does not hide a second time when the safety timeout would fire', () => {
      setup({ maxWaitMs: 1000 });
      events.next(new NavigationEnd(1, '/', '/'));
      finishAuthProbe();
      expect(isFading()).toBe(true);
      doc.body.classList.add('splash-active');

      vi.advanceTimersByTime(2000);

      expect(isAppHidden()).toBe(true);
    });

    it('stops waiting once the app is torn down', () => {
      setup({ maxWaitMs: 1000 });
      TestBed.resetTestingModule();

      vi.advanceTimersByTime(2000);

      expect(isFading()).toBe(false);
      expect(isAppHidden()).toBe(true);
    });

    it('waits for the first render instead of a navigation without a router', () => {
      setup({}, false);
      authInitialized.set(true);
      expect(isFading()).toBe(false);

      TestBed.tick();

      expect(isFading()).toBe(true);
    });
  });
});
