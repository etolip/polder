/**
 * Spec for the admin pages' small helpers: error texts, the last loaded
 * value of a resource, reloading only what failed, the first error of a
 * Signal Forms field, and scrolling an opened form into view on a narrow
 * screen. Runs zoneless.
 */

import {
  Component,
  ElementRef,
  Injector,
  inject,
  provideZonelessChangeDetection,
  resource,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form, validate } from '@angular/forms/signals';

import { i18nText } from '../../i18n/i18n-text';
import { AdminAccessError } from '../../services/admin-access.service';
import {
  ADMIN_NARROW_QUERY,
  errorDetail,
  injectTranslate,
  firstError,
  lastLoaded,
  loadFailure,
  reloadFailed,
  scrollPageTopIntoView,
} from './admin.util';

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await new Promise<void>((resolve) => setTimeout(resolve));
    TestBed.tick();
  }
}

describe('admin.util', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
  });

  it('turns a failure into its text', () => {
    const raw = (value: string) => i18nText('admin.common.raw', { value });
    expect(errorDetail(new Error('API unreachable'))).toEqual(raw('API unreachable'));
    expect(errorDetail(new Error('', { cause: new Error('Network error') }))).toEqual(
      raw('Network error'),
    );
    expect(errorDetail('broken')).toEqual(raw('broken'));
    // Without anything to show, the generic error text.
    expect(errorDetail(undefined)).toEqual(i18nText('errors.unknown'));
  });

  it('keeps the text an admin API error carries', () => {
    const text = i18nText('errors.admin.duplicate');
    expect(
      errorDetail(
        new AdminAccessError(409, 'This name is already in use.', 'duplicate', null, null, text),
      ),
    ).toBe(text);
  });

  it('translates in the active language', () => {
    const tr = TestBed.runInInjectionContext(() => injectTranslate());
    expect(tr('admin.common.loading')).toBe('Loading…');
    expect(tr('errors.unknown')).toBe('Something went wrong. Try again.');
  });

  it('keeps the last loaded value through a failed reload, and reloads only what failed', async () => {
    let fail = false;
    let loads = 0;
    const injector = TestBed.inject(Injector);
    const ok = resource({ loader: async () => 'ok', injector });
    const res = resource({
      loader: async () => {
        loads++;
        if (fail) throw new Error('Network error');
        return ['r-1'];
      },
      injector,
    });
    const last = TestBed.runInInjectionContext(() => lastLoaded(res, []));
    expect(last()).toEqual([]);
    await settle();
    expect(last()).toEqual(['r-1']);
    expect(loadFailure(res)).toBeNull();

    fail = true;
    res.reload();
    await settle();
    expect(loadFailure(res)).toEqual(i18nText('admin.common.raw', { value: 'Network error' }));
    expect(last()).toEqual(['r-1']);

    fail = false;
    const okBefore = ok.status();
    reloadFailed(ok, res);
    await settle();
    expect(loads).toBe(3);
    expect(ok.status()).toBe(okBefore);
    expect(loadFailure(res)).toBeNull();
  });

  it("gives a field's first error, or null", () => {
    const model = signal({ name: '' });
    const f = TestBed.runInInjectionContext(() =>
      form(model, (p) => {
        validate(p.name, ({ value }) =>
          value() ? null : { kind: 'rule', message: 'Enter a name.' },
        );
      }),
    );
    expect(firstError(f.name)).toBe('Enter a name.');
    model.set({ name: 'x' });
    expect(firstError(f.name)).toBeNull();
  });

  describe('scrollPageTopIntoView', () => {
    @Component({ template: '' })
    class Host {
      readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
      readonly injector = inject(Injector);
    }

    const realMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    const realScroll = HTMLElement.prototype.scrollIntoView;
    let scrolled: Element[];

    function setNarrow(narrow: boolean): void {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches: narrow && query === ADMIN_NARROW_QUERY,
          media: query,
        }),
      });
    }

    beforeEach(() => {
      scrolled = [];
      HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
        scrolled.push(this);
      };
    });

    afterEach(() => {
      HTMLElement.prototype.scrollIntoView = realScroll;
      if (realMatchMedia) Object.defineProperty(window, 'matchMedia', realMatchMedia);
      else Reflect.deleteProperty(window, 'matchMedia');
    });

    it('scrolls the page top into view after the next render on a narrow screen only', async () => {
      const fixture = TestBed.createComponent(Host);
      const { host, injector } = fixture.componentInstance;

      setNarrow(false);
      scrollPageTopIntoView(host, injector);
      await fixture.whenStable();
      expect(scrolled).toEqual([]);

      setNarrow(true);
      scrollPageTopIntoView(host, injector);
      expect(scrolled).toEqual([]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(scrolled).toEqual([host.nativeElement]);
    });
  });
});
