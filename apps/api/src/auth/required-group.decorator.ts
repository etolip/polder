/**
 * Group-based route markers, enforced by the RoleGuard:
 *
 *   - `@RequiredGroup('Polder_Users')`: membership of that identity-provider
 *     group (compared case-insensitively).
 *   - `@RequireAdmin()`: membership of the configured
 *     `identity.keycloak.adminGroup`, resolved at request time so the group
 *     name lives in the platform config only. No adminGroup configured → refused.
 *
 * Both run AFTER the global AuthGuard (which has already proven
 * authentication and general `authorized` access and populated `req.session`).
 * Use for admin-only surfaces such as the access-admin API.
 */

import { SetMetadata } from '@nestjs/common';

export const REQUIRED_GROUP_KEY = 'auth:required-group';
export const REQUIRE_ADMIN_KEY = 'auth:require-admin';

export const RequiredGroup = (group: string): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_GROUP_KEY, group);

export const RequireAdmin = (): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRE_ADMIN_KEY, true);
