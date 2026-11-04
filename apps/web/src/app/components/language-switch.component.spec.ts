/**
 * The language switch: each language named in itself, and picking one
 * switches the UI, `<html lang>` and the stored choice.
 */

import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';

import { LANG_STORAGE_KEY } from '../i18n/i18n.config';
import { LanguageSwitchComponent } from './language-switch.component';

describe('LanguageSwitchComponent', () => {
  afterEach(() => {
    localStorage.removeItem(LANG_STORAGE_KEY);
    document.documentElement.lang = '';
  });

  function render() {
    const fixture = TestBed.createComponent(LanguageSwitchComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const select = el.querySelector<HTMLSelectElement>('[data-testid="language-switch"]')!;
    return { fixture, el, select };
  }

  it('offers every language in its own name, with a labelled select', () => {
    const { el, select } = render();
    expect(Array.from(select.options).map((o) => [o.value, o.textContent?.trim(), o.lang])).toEqual(
      [
        ['en', 'English', 'en'],
        ['nl', 'Nederlands', 'nl'],
      ],
    );
    expect(select.value).toBe('en');
    expect(el.querySelector('label')?.textContent).toContain('Language');
  });

  it('switches the language when another one is picked', async () => {
    const { fixture, el, select } = render();
    select.value = 'nl';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(TestBed.inject(TranslocoService).getActiveLang()).toBe('nl');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('nl');
    expect(document.documentElement.lang).toBe('nl');
    expect(el.querySelector('label')?.textContent).toContain('Taal');
  });
});
