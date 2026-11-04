/**
 * Page titles from translation keys: a route's `title` is a key (for example
 * `shell.titles.chat`), translated in the active language with the product
 * name as `{{ product }}`, and translated again when the language changes.
 */

import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { type RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { Subject, switchMap } from 'rxjs';

import { BrandingService } from '../services/branding.service';

@Injectable({ providedIn: 'root' })
export class I18nTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly transloco = inject(TranslocoService);
  private readonly branding = inject(BrandingService);
  private readonly keys = new Subject<string>();

  constructor() {
    super();
    this.keys
      .pipe(
        switchMap((key) => this.transloco.selectTranslate(key, { product: this.branding.name() })),
      )
      .subscribe((text: string) => this.title.setTitle(text));
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.keys.next(this.buildTitle(snapshot) ?? 'shell.titles.chat');
  }
}
