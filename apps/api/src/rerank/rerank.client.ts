/**
 * HTTP client of the rerank service (services/rerank, default port 8004).
 *
 * POSTs a RerankRequest to `{config.rerank.endpoint}/rerank` and returns the
 * RerankResponse (`ranked`, highest score first). The service answers 503
 * while its model is not loaded; RerankService then falls back to the
 * unranked order. Mirrors the FusionClient shape — a thin fetch wrapper with
 * X-Request-ID propagation and an upstream-cancellable AbortSignal.
 *
 * Synchronous only: the cross-encoder is fast enough (sub-second on CPU for
 * ~15 candidates) that streaming would add no value here.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';

import { withRequestId } from '../common/request-context';
import { combineSignals } from '../common/abort-signals';
import type { RerankConfig } from '../config/configuration';

import { RERANK_CONFIG } from './rerank.tokens';
import type { RerankRequest, RerankResponse } from './rerank.types';

@Injectable()
export class RerankClient {
  private readonly logger = new Logger(RerankClient.name);

  constructor(@Inject(RERANK_CONFIG) private readonly cfg: RerankConfig) {}

  async rerank(
    req: RerankRequest,
    requestId?: string,
    upstreamSignal?: AbortSignal,
  ): Promise<RerankResponse> {
    const headers = withRequestId(
      { 'content-type': 'application/json', accept: 'application/json' },
      requestId,
    );
    const signal = combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), upstreamSignal);
    const res = await fetch(`${this.cfg.endpoint}/rerank`, {
      method: 'POST',
      headers,
      body: JSON.stringify(req),
      signal,
    });
    if (!res.ok) {
      throw new Error(`rerank /rerank returned HTTP ${res.status}`);
    }
    return (await res.json()) as RerankResponse;
  }
}
