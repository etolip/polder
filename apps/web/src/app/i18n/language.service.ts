/**
 * The active UI language.
 *
 * Starts in the language `initialLang()` resolves (stored choice, else the
 * browser's languages, else English; see i18n.config.ts) and keeps
 * `<html lang>` in step with it, so screen readers and hyphenation follow.
 * Only an explicit choice (`set`) is stored.
 */

import { DOCUMENT, Service, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoService } from '@jsverse/transloco';

import { type AppLang, AVAILABLE_LANGS, DEFAULT_LANG, isAppLang, storeLang } from './i18n.config';

@Service()
export class LanguageService {
  private readonly transloco = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);

  readonly available: readonly AppLang[] = AVAILABLE_LANGS;

  private readonly active = toSignal(this.transloco.langChanges$, {
    initialValue: this.transloco.getActiveLang(),
  });

  /** The active language. */
  readonly lang = (): AppLang => {
    const lang = this.active();
    return isAppLang(lang) ? lang : DEFAULT_LANG;
  };

  constructor() {
    effect(() => {
      this.document.documentElement.lang = this.lang();
    });
  }

  /**
   * Switches the UI to `lang` and remembers the choice. The translations
   * load first, so code that translates on the switch finds them; a failed
   * load still switches (texts then fall back to English).
   */
  set(lang: AppLang): void {
    storeLang(lang);
    const activate = (): void => {
      this.transloco.setActiveLang(lang);
    };
    this.transloco.load(lang).subscribe({ complete: activate, error: activate });
  }
}
