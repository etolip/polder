/**
 * MediaModule — wires the agent-media proxy:
 *   - MEDIA_CONFIG / MEDIA_AGENTS_CONFIG providers sourced from the config file
 *   - MediaClient (HTTP client to whichever agent owns the requested source)
 *   - MediaService (validation + magic-byte check)
 *   - MediaController (REST surface under /api/media/**)
 *
 * The global AuthGuard (mounted by AuthModule when SSO is enabled) and
 * the global UserThrottlerGuard apply automatically. Roles and permissions
 * are checked in the controller, not
 * with a decorator: the source is a route parameter, so MediaController
 * asks AccessPolicyService (global AccessModule) whether `:source` is
 * granted before MediaService runs, and refuses with a 403 AccessDeniedBody.
 */

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import type { PolderConfig } from '../config/configuration';

import { MediaClient } from './media.client';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { MEDIA_AGENTS_CONFIG, MEDIA_CONFIG } from './media.tokens';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: MEDIA_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => cfg.getOrThrow<PolderConfig['media']>('media'),
    },
    {
      provide: MEDIA_AGENTS_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => cfg.getOrThrow<PolderConfig['agents']>('agents'),
    },
    MediaClient,
    MediaService,
  ],
  controllers: [MediaController],
  exports: [MediaService],
})
export class MediaModule {}
