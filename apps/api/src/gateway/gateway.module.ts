/**
 * Gateway module — wires the three agent clients and the fan-out service.
 *
 * Each client gets its config slice via a dedicated DI token, populated
 * from the `agents` section of the config file.
 */

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import type { PolderConfig } from '../config/configuration';

import { ConfluenceClient } from './confluence.client';
import { JiraClient } from './jira.client';
import { FilesystemClient } from './filesystem.client';
import { GatewayService } from './gateway.service';
import {
  GATEWAY_CONFLUENCE_CONFIG,
  GATEWAY_JIRA_CONFIG,
  GATEWAY_FILESYSTEM_CONFIG,
} from './gateway.tokens';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: GATEWAY_CONFLUENCE_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) =>
        cfg.getOrThrow<PolderConfig['agents']['confluence']>('agents.confluence'),
    },
    {
      provide: GATEWAY_JIRA_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) =>
        cfg.getOrThrow<PolderConfig['agents']['jira']>('agents.jira'),
    },
    {
      provide: GATEWAY_FILESYSTEM_CONFIG,
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) =>
        cfg.getOrThrow<PolderConfig['agents']['filesystem']>('agents.filesystem'),
    },
    ConfluenceClient,
    JiraClient,
    FilesystemClient,
    GatewayService,
  ],
  exports: [GatewayService],
})
export class GatewayModule {}
