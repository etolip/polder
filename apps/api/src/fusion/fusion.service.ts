/**
 * FusionService — thin wrapper around FusionClient that adds latency
 * measurement. Kept separate from the client itself so unit tests can
 * stub the HTTP layer without going through the timing logic.
 */

import { Injectable } from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { FusionResponse, FusionStreamChunk, Snippet } from '@polder-ai/shared-types';

import { FusionClient } from './fusion.client';

export interface FusionResult {
  response: FusionResponse;
  fusionLatencyMs: number;
}

@Injectable()
export class FusionService {
  constructor(private readonly client: FusionClient) {}

  async synthesize(
    question: string,
    snippets: Snippet[],
    requestId?: string,
    threadSummary?: string,
  ): Promise<FusionResult> {
    const start = Date.now();
    const response = await this.client.synthesize({ question, snippets, threadSummary }, requestId);
    return { response, fusionLatencyMs: Date.now() - start };
  }

  /** Streaming counterpart used by the chat SSE flow. */
  synthesizeStream(
    question: string,
    snippets: Snippet[],
    requestId?: string,
    threadSummary?: string,
    upstreamSignal?: AbortSignal,
  ): Observable<FusionStreamChunk> {
    return this.client.synthesizeStream(
      { question, snippets, threadSummary },
      requestId,
      upstreamSignal,
    );
  }
}
