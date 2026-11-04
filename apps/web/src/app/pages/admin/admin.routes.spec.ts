/**
 * Spec for the /admin child routes: Roles and Change log, with translated
 * page titles, and /admin itself landing on Roles.
 *
 * The real ADMIN_ROUTES under /admin, with the shell and pages swapped for
 * blank components so nothing loads data; the app's title strategy
 * translates the titles with the English catalog.
 */

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, RouterOutlet, TitleStrategy, provideRouter, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { I18nTitleStrategy } from '../../i18n/i18n-title.strategy';
import { ADMIN_ROUTES } from './admin.routes';

@Component({ template: '' })
class BlankPage {}

@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class BlankShell {}

async function visit(url: string): Promise<{ url: string; title: string }> {
  const [shell] = ADMIN_ROUTES;
  const routes: Routes = [
    {
      path: 'admin',
      children: [
        {
          ...shell,
          component: BlankShell,
          children: (shell?.children ?? []).map((r) =>
            r.component ? { ...r, component: BlankPage } : r,
          ),
        },
      ],
    },
  ];
  TestBed.configureTestingModule({
    providers: [
      provideRouter(routes),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: TitleStrategy, useClass: I18nTitleStrategy },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  return { url: TestBed.inject(Router).url, title: TestBed.inject(Title).getTitle() };
}

describe('admin routes', () => {
  it('has exactly the Roles and Change log pages', () => {
    const [shell] = ADMIN_ROUTES;
    const paths = (shell?.children ?? []).filter((r) => r.component).map((r) => r.path);
    expect(paths).toEqual(['roles', 'audit']);
  });

  it('lands /admin on Roles', async () => {
    expect((await visit('/admin')).url).toBe('/admin/roles');
  });

  for (const [path, title] of [
    ['roles', 'Roles · Administration · Polder'],
    ['audit', 'Change log · Administration · Polder'],
  ] as const) {
    it(`/admin/${path} has a translated title`, async () => {
      expect(await visit(`/admin/${path}`)).toEqual({ url: `/admin/${path}`, title });
    });
  }
});
