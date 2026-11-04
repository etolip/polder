/**
 * Small helpers shared by the admin pages: error texts, a translate function
 * that follows the language, the last value a
 * resource loaded, reloading what failed after a gateway outage, the first
 * error of a Signal Forms field, and bringing an opened form into view on a
 * phone.
 */

import {
  type ElementRef,
  type Injector,
  type Resource,
  type Signal,
  afterNextRender,
  inject,
  linkedSignal,
} from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

import { type I18nText, i18nText } from '../../i18n/i18n-text';
import { LanguageService } from '../../i18n/language.service';
import { AdminAccessError } from '../../services/admin-access.service';
import type { TranslateFn } from '../../services/access.util';
import { rawText } from './access-admin.util';

/** The admin layout's breakpoint: up to here the list and the form take turns. */
export const ADMIN_NARROW_QUERY = '(max-width: 800px)';

/**
 * A translate function for code that builds plain strings (labels, diff
 * lines) in a template or a `computed()`: it reads the active language, so
 * what it feeds re-renders when the language is switched. Call it in an
 * injection context.
 */
export function injectTranslate(): TranslateFn {
  const transloco = inject(TranslocoService);
  const language = inject(LanguageService);
  return (key, params) => {
    language.lang();
    return transloco.translate(key, params);
  };
}

/**
 * The text of a failure, as the admin pages show it. An admin API error
 * carries its own translated text; for another Error its message is shown
 * as it is. Angular wraps a non-Error thrown by a loader; its `cause` is
 * what was thrown.
 */
export function errorDetail(err: unknown): I18nText {
  if (err instanceof AdminAccessError && err.text) return err.text;
  if (err instanceof Error) {
    if (err.message) return rawText(err.message);
    if (err.cause !== undefined && err.cause !== err) return errorDetail(err.cause);
    return rawText(err.name);
  }
  if (typeof err === 'string' && err) return rawText(err);
  return i18nText('errors.unknown');
}

/**
 * The value `res` loaded last: kept while it reloads and after a failed
 * reload, `initial` until the first load succeeds.
 */
export function lastLoaded<T>(res: Resource<T | undefined>, initial: NoInfer<T>): Signal<T> {
  const loaded = linkedSignal<{ value: T } | null, T>({
    source: () => (res.hasValue() ? { value: res.value() as T } : null),
    computation: (current, previous) => (current ? current.value : (previous?.value ?? initial)),
  });
  return loaded.asReadonly();
}

/** Why `res` failed to load, or null while it did not fail. */
export function loadFailure(res: Pick<Resource<unknown>, 'status' | 'error'>): I18nText | null {
  return res.status() === 'error' ? errorDetail(res.error()) : null;
}

/** Loads again each of `resources` that is in the error state; the others are left alone. */
export function reloadFailed(
  ...resources: Pick<Resource<unknown> & { reload(): boolean }, 'status' | 'reload'>[]
): void {
  for (const res of resources) {
    if (res.status() === 'error') res.reload();
  }
}

/** The first validation error of a Signal Forms field, or null when it has none. */
export function firstError(
  field: () => { errors(): readonly { kind: string; message?: string }[] },
): string | null {
  const error = field().errors()[0];
  return error ? (error.message ?? error.kind) : null;
}

/**
 * On a narrow screen an opened form replaces the list, possibly far down the
 * page: scroll the page's top into view once it has rendered. Wide screens
 * keep their scroll position.
 */
export function scrollPageTopIntoView(host: ElementRef<HTMLElement>, injector: Injector): void {
  const view = host.nativeElement.ownerDocument.defaultView;
  if (
    !view ||
    typeof view.matchMedia !== 'function' ||
    !view.matchMedia(ADMIN_NARROW_QUERY).matches
  )
    return;
  afterNextRender(() => host.nativeElement.scrollIntoView?.({ block: 'start' }), { injector });
}
