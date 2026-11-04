/**
 * AutoLoginHintFilter: adds `autoLogin` to the 401 of GET /api/auth/me.
 *
 * The web app probes /api/auth/me at start-up; on a 401 it decides whether to
 * send the browser to /api/auth/login by itself (useful when the identity
 * provider signs users in without a prompt). `identity.keycloak.autoLogin:
 * false` turns that off, and this body field is how the web app learns it.
 *
 * The 401 is thrown by the AuthGuard before the handler runs; a filter on the
 * route still sees it. Status, Nest's error fields and the `code` stay as
 * they were.
 */

import {
  Catch,
  Inject,
  UnauthorizedException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { AuthMeUnauthorizedBody } from '@polder-ai/shared-types';
import type { Response } from 'express';

import type { KeycloakConfig } from '../config/configuration';

import { KEYCLOAK_CONFIG } from './auth.tokens';

@Catch(UnauthorizedException)
export class AutoLoginHintFilter implements ExceptionFilter {
  constructor(@Inject(KEYCLOAK_CONFIG) private readonly cfg: KeycloakConfig) {}

  catch(exception: UnauthorizedException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status = exception.getStatus();
    const original = exception.getResponse();
    const base =
      typeof original === 'object' && original !== null
        ? (original as Omit<AuthMeUnauthorizedBody, 'autoLogin'>)
        : { statusCode: status, message: String(original) };
    const body: AuthMeUnauthorizedBody = { ...base, autoLogin: this.cfg.autoLogin };
    res.status(status).json(body);
  }
}
