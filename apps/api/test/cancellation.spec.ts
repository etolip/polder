/**
 * SSE cancellation contract: when the Observable returned by
 * ChatStreamService is unsubscribed (simulating a client disconnect),
 * the AbortControllers wrapping the in-flight agent fan-out and the
 * fusion-service fetch must fire within a few milliseconds.
 *
 * The test mocks both the GatewayService and the FusionService to
 * capture the upstream signal; no real fetch calls are made.
 */

import { Observable } from 'rxjs';
import type { FusionStreamChunk } from '@polder-ai/shared-types';

import { ChatStreamService } from '../src/chat/chat-stream.service';
import type { FanOutEvent, GatewayService } from '../src/gateway/gateway.service';
import type { FusionService } from '../src/fusion/fusion.service';
import type { RerankService } from '../src/rerank/rerank.service';
import type { ThreadsService } from '../src/threads/threads.service';

// ThreadsService is unused on the no-userId code path exercised by these
// cancellation tests, so a bare cast is sufficient.
const stubThreads = {} as unknown as ThreadsService;

// Pass-through reranker; cancellation tests fire abort before
// the rerank promise resolves, so the rerank call is effectively a no-op.
const passthroughRerank = {
  rerank: jest.fn().mockImplementation(async (_q: string, snippets) => ({
    snippets,
    applied: false,
    latencyMs: null,
    fallbackReason: 'disabled',
  })),
} as unknown as RerankService;

// Pass-through relevance gate for the same reason: cancellation
// fires before the rerank promise resolves, so the filter is a no-op.
const passthroughRelevance = {
  filter: jest.fn().mockImplementation(async (_q: string, summary?: string) => summary),
} as unknown as import('../src/threads/thread-relevance.service').ThreadRelevanceService;

describe('SSE cancellation contract', () => {
  it('aborts the gateway fan-out signal when the stream is unsubscribed', async () => {
    let captured: AbortSignal | undefined;
    const gateway = {
      fanOutObservable: jest
        .fn()
        .mockImplementation((_q: string, opts: { signal?: AbortSignal }) => {
          captured = opts.signal;
          // Long-running observable that never completes on its own.
          return new Observable<FanOutEvent>(() => undefined);
        }),
    } as unknown as GatewayService;
    const fusion = { synthesizeStream: jest.fn() } as unknown as FusionService;

    const svc = new ChatStreamService(
      gateway,
      fusion,
      passthroughRerank,
      stubThreads,
      passthroughRelevance,
    );
    const sub = svc.stream({ question: 'q' }, 'req-c1').subscribe({ next: () => undefined });

    expect(captured?.aborted).toBe(false);
    sub.unsubscribe();
    // AbortController.abort() is synchronous.
    expect(captured?.aborted).toBe(true);
  });

  it('aborts the fusion-stream signal when the stream is unsubscribed mid-token', async () => {
    let fusionSignal: AbortSignal | undefined;
    const gateway = {
      fanOutObservable: jest
        .fn()
        .mockImplementation((_q: string, opts: { signal?: AbortSignal }) => {
          return new Observable<FanOutEvent>((sub) => {
            // Emit a single done so we move into the fusion phase.
            sub.next({
              source: 'confluence',
              phase: 'agent.confluence.done',
              latencyMs: 1,
              snippets: [
                {
                  id: 'conf-1',
                  source: 'confluence',
                  title: 't',
                  url: 'u',
                  score: 1,
                  text: 's',
                  metadata: {},
                },
              ],
            });
            sub.complete();
            // Return a teardown that re-throws if abort fires after complete (no-op here).
            return () => {
              // The upstream signal still gets aborted on outer unsubscribe; fine.
              void opts;
            };
          });
        }),
    } as unknown as GatewayService;
    const fusion = {
      synthesizeStream: jest
        .fn()
        .mockImplementation((_q, _s, _r, _ts, sig: AbortSignal | undefined) => {
          fusionSignal = sig;
          return new Observable<FusionStreamChunk>((sub) => {
            // Emit one token then go silent — simulates an LLM that's still
            // generating when the client disconnects.
            sub.next({ type: 'token', text: 'partial' });
          });
        }),
    } as unknown as FusionService;

    const svc = new ChatStreamService(
      gateway,
      fusion,
      passthroughRerank,
      stubThreads,
      passthroughRelevance,
    );
    const tokens: string[] = [];
    const sub = svc.stream({ question: 'q' }, 'req-c2').subscribe({
      next: (e) => {
        if (e.type === 'token') tokens.push(e.text);
      },
    });

    // Allow the fan-out subject to drain into the fusion path.
    await new Promise((r) => setTimeout(r, 5));
    expect(tokens).toContain('partial');
    expect(fusionSignal?.aborted).toBe(false);

    sub.unsubscribe();
    expect(fusionSignal?.aborted).toBe(true);
  });
});
