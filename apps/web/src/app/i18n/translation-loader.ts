/**
 * Transloco loader that fetches one file per area
 * (`i18n/<lang>/<area>.json`, served from `public/`) and puts each under its
 * area name: the file `shell.json` becomes the `shell` subtree, so the key
 * `shell.header.openSidebar` is `header.openSidebar` in that file. A file
 * that fails to load leaves its area empty; Transloco then falls back to
 * English for those keys.
 */

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Translation, TranslocoLoader } from '@jsverse/transloco';
import { type Observable, catchError, forkJoin, map, of } from 'rxjs';

import { I18N_AREAS, type I18nArea } from './i18n.config';

/** Merges the per-area files of one language into one translation. */
export function mergeAreas(files: Partial<Record<I18nArea, Translation>>): Translation {
  const merged: Translation = {};
  for (const area of I18N_AREAS) {
    merged[area] = files[area] ?? {};
  }
  return merged;
}

@Injectable({ providedIn: 'root' })
export class AreaTranslationLoader implements TranslocoLoader {
  private readonly http = inject(HttpClient);

  getTranslation(lang: string): Observable<Translation> {
    const files = I18N_AREAS.map((area) =>
      this.http.get<Translation>(`i18n/${encodeURIComponent(lang)}/${area}.json`).pipe(
        catchError((err: unknown) => {
          console.warn(`[i18n] ${lang}/${area}.json not loaded`, err);
          return of({} as Translation);
        }),
        map((translation) => [area, translation] as const),
      ),
    );
    return forkJoin(files).pipe(map((entries) => mergeAreas(Object.fromEntries(entries))));
  }
}
