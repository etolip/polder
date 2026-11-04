/**
 * Rerank module — exposes RerankService backed by RerankClient.
 *
 * Used by the gateway-fusion bridge in AskService and ChatStreamService to
 * reorder snippets between the agent fan-out and the fusion call.
 */

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import type { PolderConfig } from '../config/configuration';

import { RerankClient } from './rerank.client';
import { RerankService } from './rerank.service';
import { RERANK_CONFIG } from './rerank.tokens';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: RERANK_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => cfg.getOrThrow<PolderConfig['rerank']>('rerank'),
    },
    RerankClient,
    RerankService,
  ],
  exports: [RerankService, RerankClient],
})
export class RerankModule {}
