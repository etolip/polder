/**
 * Top-level routes for the Polder web app: the chat at `/` and the
 * administration under `/admin`. Titles are translation keys
 * (I18nTitleStrategy).
 */

import type { Routes } from '@angular/router';

import { adminGuard } from './guards/admin.guard';

export const routes: Routes = [
  {
    // Lazy children instead of loadComponent: the chat route carries the
    // ngx-markdown + highlight.js providers. `full` keeps /admin from
    // loading the chat chunk just to try matching its children.
    path: '',
    pathMatch: 'full',
    title: 'shell.titles.chat',
    loadChildren: () => import('./pages/chat/chat.routes').then((m) => m.CHAT_ROUTES),
  },
  {
    // Gated on the configured admin group (a UX gate; the API's RoleGuard
    // is authoritative).
    // canMatch runs before the lazy children load, so a non-admin never
    // downloads the admin chunk.
    path: 'admin',
    canMatch: [adminGuard],
    loadChildren: () => import('./pages/admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
