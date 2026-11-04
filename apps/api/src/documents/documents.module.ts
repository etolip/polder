/**
 * DocumentsModule — wires the document-tools service proxy:
 *   - DOCUMENT_TOOLS_CONFIG provider sourced from the config file
 *   - DocumentsClient (HTTP client to the service)
 *   - DocumentsService (validation + audit-log + cache)
 *   - DocumentsController (REST surface under /api/documents/**)
 *
 * The global AuthGuard (mounted by AuthModule when SSO is enabled) and
 * the global UserThrottlerGuard apply automatically. Roles and permissions
 * do need a marker: the controller
 * class carries `@RequireFeature('documents')`, which attaches the
 * FeatureGuard, so every `/api/documents/*` route answers a refused user
 * with a 403 AccessDeniedBody. AccessPolicyService comes from the global
 * AccessModule; nothing to import here.
 */

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import type { PolderConfig } from '../config/configuration';

import { DocumentsClient } from './documents.client';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { DOCUMENT_TOOLS_CONFIG } from './documents.tokens';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: DOCUMENT_TOOLS_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) =>
        cfg.getOrThrow<PolderConfig['documentTools']>('documentTools'),
    },
    DocumentsClient,
    DocumentsService,
  ],
  controllers: [DocumentsController],
  exports: [DocumentsService],
})
export class DocumentsModule {}
