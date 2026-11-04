/**
 * Polder root component: a router-outlet host. Layout lives in the pages
 * (`ChatPageComponent`, `AdminShellComponent`); this component instantiates
 * ThemeService and LanguageService so the persisted (or system) theme and
 * the language of `<html>` apply as early as possible during bootstrap.
 */

import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { LanguageService } from './i18n/language.service';
import { ThemeService } from './services/theme.service';

@Component({
  selector: 'pl-root',
  imports: [RouterOutlet],
  template: `<router-outlet />`,
})
export class AppComponent {
  // Side-effects: ThemeService applies the persisted theme, LanguageService
  // keeps <html lang> in step with the active language.
  private readonly _theme = inject(ThemeService);
  private readonly _language = inject(LanguageService);
}
