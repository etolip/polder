/**
 * `{{ text | plText }}`: renders an {@link I18nText} in the active language
 * and follows language switches, by delegating to Transloco's own
 * `transloco` pipe. Nested I18nText parameters are translated first. `null`
 * renders as an empty string.
 */

import { ChangeDetectorRef, type OnDestroy, Pipe, type PipeTransform, inject } from '@angular/core';
import {
  TRANSLOCO_LANG,
  TRANSLOCO_SCOPE,
  TranslocoPipe,
  TranslocoService,
} from '@jsverse/transloco';

import { type I18nParam, type I18nText, isI18nText } from './i18n-text';

type HashMap = Record<string, unknown>;

@Pipe({ name: 'plText', pure: false })
export class I18nTextPipe implements PipeTransform, OnDestroy {
  private readonly i18n = inject(TranslocoService);
  private readonly inner = new TranslocoPipe(
    this.i18n,
    inject(TRANSLOCO_SCOPE, { optional: true }) ?? undefined,
    inject(TRANSLOCO_LANG, { optional: true }) ?? undefined,
    inject(ChangeDetectorRef),
  );

  transform(text: I18nText | null | undefined): string {
    if (!text) {
      return '';
    }
    return this.inner.transform(text.key, resolveParams(this.i18n, text.params)) ?? '';
  }

  ngOnDestroy(): void {
    this.inner.ngOnDestroy();
  }
}

/** Translates `text` once, in the active language (for code that needs a plain string). */
export function translateText(i18n: TranslocoService, text: I18nText): string {
  return i18n.translate(text.key, resolveParams(i18n, text.params));
}

function resolveParams(i18n: TranslocoService, params: I18nText['params']): HashMap | undefined {
  if (!params) {
    return undefined;
  }
  const out: HashMap = {};
  for (const [name, value] of Object.entries(params)) {
    out[name] = resolveParam(i18n, value);
  }
  return out;
}

function resolveParam(i18n: TranslocoService, value: I18nParam): string | number {
  return isI18nText(value) ? translateText(i18n, value) : value;
}
