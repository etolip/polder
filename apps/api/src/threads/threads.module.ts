/**
 * Threads module — exposes the /api/threads CRUD surface and the
 * ThreadsService used by AskService and ChatStreamService for persistence.
 */

import { Module } from '@nestjs/common';

import { RerankModule } from '../rerank/rerank.module';

import { ThreadRelevanceService } from './thread-relevance.service';
import { ThreadsController } from './threads.controller';
import { ThreadsService } from './threads.service';

@Module({
  imports: [RerankModule],
  controllers: [ThreadsController],
  providers: [ThreadsService, ThreadRelevanceService],
  exports: [ThreadsService, ThreadRelevanceService],
})
export class ThreadsModule {}
