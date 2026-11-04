/**
 * GatewayService — fans out a single question to the RAG agents (confluence,
 * jira, filesystem; the requested subset) in parallel, returning their merged
 * snippets plus per-agent latency and error metadata.
 *
 * Failure isolation: a single failing agent must not break the response;
 * we use Promise.allSettled and surface the failure as a string in the
 * `errors` map plus a null latency for that source.
 *
 * `fanOutObservable` emits per-agent transition events as they happen
 * (fetching → done | skipped) so that the streaming SSE endpoint can forward
 * them to the client. The synchronous `fanOut` collects the same events for
 * the /api/ask flow.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import type { AgentSource, Snippet, StreamPhase } from '@polder-ai/shared-types';

import { ConfluenceClient } from './confluence.client';
import { JiraClient } from './jira.client';
import { FilesystemClient } from './filesystem.client';

export interface FanOutResult {
  snippets: Snippet[];
  latencies: Partial<Record<AgentSource, number | null>>;
  errors: Partial<Record<AgentSource, string>>;
}

interface FanOutOptions {
  topK?: number;
  sources?: AgentSource[];
  requestId?: string;
  /** Optional abort signal — when triggered, in-flight agent calls are canceled. */
  signal?: AbortSignal;
}

/** Single transition event emitted by `fanOutObservable`. */
export interface FanOutEvent {
  source: AgentSource;
  phase: StreamPhase;
  /** Wall-clock latency in ms. Present on `done` and `skipped`. */
  latencyMs?: number;
  /** Snippets returned by the agent. Present on `done`. */
  snippets?: Snippet[];
  /** Error reason. Present on `skipped`. */
  error?: string;
}

interface AgentTask {
  source: AgentSource;
  invoke: () => Promise<Snippet[]>;
}

@Injectable()
export class GatewayService {
  private readonly logger = new Logger(GatewayService.name);

  constructor(
    private readonly confluence: ConfluenceClient,
    private readonly jira: JiraClient,
    private readonly filesystem: FilesystemClient,
  ) {}

  async fanOut(question: string, options: FanOutOptions = {}): Promise<FanOutResult> {
    const result: FanOutResult = { snippets: [], latencies: {}, errors: {} };
    await new Promise<void>((resolve) => {
      const sub = this.fanOutObservable(question, options).subscribe({
        next: (evt) => {
          if (evt.phase.endsWith('.done')) {
            if (evt.snippets) result.snippets.push(...evt.snippets);
            result.latencies[evt.source] = evt.latencyMs ?? null;
          } else if (evt.phase.endsWith('.skipped')) {
            result.latencies[evt.source] = null;
            if (evt.error) result.errors[evt.source] = evt.error;
          }
        },
        complete: () => {
          sub.unsubscribe();
          resolve();
        },
        error: () => {
          sub.unsubscribe();
          resolve();
        },
      });
    });
    return result;
  }

  /**
   * Streaming variant: emits one event per agent as it transitions through
   * fetching → (done | skipped). Completes once all agents have finished.
   *
   * The optional `signal` is forwarded to every agent client so that an
   * upstream client disconnect (SSE unsubscribe) cancels in-flight calls.
   */
  fanOutObservable(question: string, options: FanOutOptions = {}): Observable<FanOutEvent> {
    const enabled: AgentSource[] = options.sources ?? ['confluence', 'jira', 'filesystem'];
    const sourcesSet = new Set<AgentSource>(enabled);
    const callOptions = {
      topK: options.topK,
      requestId: options.requestId,
      signal: options.signal,
    };

    const tasks: AgentTask[] = [];
    if (sourcesSet.has('confluence')) {
      tasks.push({
        source: 'confluence',
        invoke: () => this.confluence.search(question, callOptions),
      });
    }
    if (sourcesSet.has('jira')) {
      tasks.push({ source: 'jira', invoke: () => this.jira.search(question, callOptions) });
    }
    if (sourcesSet.has('filesystem')) {
      tasks.push({
        source: 'filesystem',
        invoke: () => this.filesystem.search(question, callOptions),
      });
    }

    return new Observable<FanOutEvent>((subscriber) => {
      const subject = new Subject<FanOutEvent>();
      const sub = subject.subscribe(subscriber);

      // Emit fetching events synchronously, then kick off the calls.
      const starts = new Map<AgentSource, number>();
      const promises = tasks.map((t) => {
        starts.set(t.source, Date.now());
        subject.next({ source: t.source, phase: this.phaseFor(t.source, 'fetching') });
        return t
          .invoke()
          .then((snippets) => {
            const latencyMs = Date.now() - (starts.get(t.source) ?? Date.now());
            subject.next({
              source: t.source,
              phase: this.phaseFor(t.source, 'done'),
              latencyMs,
              snippets,
            });
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            const latencyMs = Date.now() - (starts.get(t.source) ?? Date.now());
            this.logger.warn(`agent ${t.source} failed: ${message}`);
            subject.next({
              source: t.source,
              phase: this.phaseFor(t.source, 'skipped'),
              latencyMs,
              error: message,
            });
          });
      });

      Promise.allSettled(promises).then(() => {
        subject.complete();
      });

      return () => {
        sub.unsubscribe();
      };
    });
  }

  private phaseFor(source: AgentSource, kind: 'fetching' | 'done' | 'skipped'): StreamPhase {
    return `agent.${source}.${kind}` as StreamPhase;
  }
}
