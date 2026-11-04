/**
 * Transloco for the app: English default and fallback, Dutch available, the
 * start language from `initialLang()` (stored choice, browser, English),
 * translations from `public/i18n/<lang>/<area>.json` (AreaTranslationLoader)
 * and route titles as translation keys (I18nTitleStrategy).
 *
 * The start language is loaded before the first screen renders, so no key
 * ever flashes; a failed load still lets the app start (keys then show
 * their English fallback where it loaded).
 */

import {
  type EnvironmentProviders,
  type Provider,
  inject,
  isDevMode,
  provideAppInitializer,
} from '@angular/core';
import { TitleStrategy } from '@angular/router';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { AVAILABLE_LANGS, DEFAULT_LANG, initialLang } from './i18n.config';
import { I18nTitleStrategy } from './i18n-title.strategy';
import { LanguageService } from './language.service';
import { AreaTranslationLoader } from './translation-loader';

export function provideI18n(): (Provider | EnvironmentProviders)[] {
  return [
    provideTransloco({
      config: {
        availableLangs: [...AVAILABLE_LANGS],
        defaultLang: DEFAULT_LANG,
        fallbackLang: DEFAULT_LANG,
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
        missingHandler: { useFallbackTranslation: true, logMissingKey: isDevMode() },
      },
      loader: AreaTranslationLoader,
    }),
    { provide: TitleStrategy, useClass: I18nTitleStrategy },
    provideAppInitializer(async () => {
      const transloco = inject(TranslocoService);
      // Instantiated here so <html lang> follows from the start.
      inject(LanguageService);
      const lang = initialLang();
      try {
        await firstValueFrom(transloco.load(lang));
      } catch {
        // The app still starts; missing texts fall back to English.
      }
      transloco.setActiveLang(lang);
    }),
  ];
}
