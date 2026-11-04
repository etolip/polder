/**
 * Lazy child routes for the /admin section. Mounted from app.routes.ts behind
 * the adminGuard (a UX gate; the API's RoleGuard is authoritative).
 *
 * Titles are translation keys (shell.titles.*), translated by
 * I18nTitleStrategy.
 */

import type { Routes } from '@angular/router';

import { AccessAuditPageComponent } from './access-audit.component';
import { AccessRolesPageComponent } from './access-roles.component';
import { AdminShellComponent } from './admin-shell.component';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    component: AdminShellComponent,
    children: [
      { path: '', redirectTo: 'roles', pathMatch: 'full' },
      {
        path: 'roles',
        title: 'shell.titles.adminRoles',
        component: AccessRolesPageComponent,
      },
      {
        path: 'audit',
        title: 'shell.titles.adminAudit',
        component: AccessAuditPageComponent,
      },
    ],
  },
];
