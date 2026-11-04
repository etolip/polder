/**
 * AuthModule: wires OIDC sign-in through Keycloak (BFF pattern) into the
 * NestJS app.
 *
 * Conditional: only mounted when identity.keycloak.enabled is true. When
 * disabled the anonymous UUID-cookie identity (IdentityModule) is the only
 * identity source, which the config allows on loopback only.
 */

import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';

import type { IdentityConfig, KeycloakConfig } from '../config/configuration';

import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { KEYCLOAK_CONFIG, SESSION_SECRET } from './auth.tokens';
import { KeycloakService } from './keycloak.service';
import { SessionService } from './session.service';

@Module({})
export class AuthModule {
  static forRoot(): DynamicModule {
    return {
      module: AuthModule,
      providers: [
        {
          provide: KEYCLOAK_CONFIG,
          inject: [ConfigService],
          useFactory: (cfg: ConfigService): KeycloakConfig => {
            const identity = cfg.get<IdentityConfig>('identity');
            if (!identity?.keycloak?.enabled) {
              throw new Error(
                'AuthModule.forRoot() called but identity.keycloak.enabled is not true',
              );
            }
            return identity.keycloak;
          },
        },
        {
          provide: SESSION_SECRET,
          useFactory: (): Uint8Array => SessionService.loadSecretFromEnv(),
        },
        KeycloakService,
        SessionService,
        AuthGuard,
        // Apply AuthGuard globally so /api/* is protected by default.
        // AuthController routes (login/callback/logout) carry @Public(); the
        // HealthController and IdentityController.whoami do too, so
        // monitoring and pre-sign-in bootstrap calls keep working.
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
      controllers: [AuthController],
      exports: [SessionService, KeycloakService, AuthGuard, KEYCLOAK_CONFIG],
    };
  }
}
