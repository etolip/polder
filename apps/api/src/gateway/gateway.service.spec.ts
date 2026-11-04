/**
 * Unit tests for GatewayService — the parallel fan-out across the three
 * agent clients. Validates partial-failure handling, error mapping and
 * latency bookkeeping.
 */

import type { Snippet } from '@polder-ai/shared-types';

import { GatewayService } from './gateway.service';
import { ConfluenceClient } from './confluence.client';
import { JiraClient } from './jira.client';
import { FilesystemClient } from './filesystem.client';

function snippet(id: string, source: Snippet['source']): Snippet {
  return { id, source, title: id, url: `http://x/${id}`, score: 1, text: id, metadata: {} };
}

function makeService(
  confluence: jest.Mock,
  jira: jest.Mock,
  filesystem: jest.Mock = jest.fn().mockResolvedValue([]),
): GatewayService {
  const conf = { search: confluence } as unknown as ConfluenceClient;
  const j = { search: jira } as unknown as JiraClient;
  const fs = { search: filesystem } as unknown as FilesystemClient;
  return new GatewayService(conf, j, fs);
}

describe('GatewayService.fanOut', () => {
  it('aggregates snippets from all three agents in parallel', async () => {
    const confluence = jest.fn().mockResolvedValue([snippet('conf-1', 'confluence')]);
    const jira = jest.fn().mockResolvedValue([snippet('jira-1', 'jira')]);
    const filesystem = jest.fn().mockResolvedValue([snippet('fs-0', 'filesystem')]);
    const svc = makeService(confluence, jira, filesystem);

    const result = await svc.fanOut('q', { requestId: 'r-1' });
    expect(result.snippets.map((s) => s.id).sort()).toEqual(['conf-1', 'fs-0', 'jira-1']);
    expect(result.errors).toEqual({});
    expect(result.latencies.confluence).not.toBeNull();
    expect(result.latencies.jira).not.toBeNull();
    expect(result.latencies.filesystem).not.toBeNull();
    // requestId propagated
    expect(confluence).toHaveBeenCalledWith('q', expect.objectContaining({ requestId: 'r-1' }));
  });

  it('records partial failure as null latency + error string without throwing', async () => {
    const confluence = jest.fn().mockResolvedValue([snippet('conf-1', 'confluence')]);
    const jira = jest.fn().mockRejectedValue(new Error('connection refused'));
    const filesystem = jest.fn().mockResolvedValue([snippet('fs-0', 'filesystem')]);
    const svc = makeService(confluence, jira, filesystem);

    const result = await svc.fanOut('q');
    expect(result.snippets.map((s) => s.id).sort()).toEqual(['conf-1', 'fs-0']);
    expect(result.errors.jira).toMatch(/connection refused/);
    expect(result.latencies.jira).toBeNull();
  });

  it('honors the sources filter (only queries selected agents)', async () => {
    const confluence = jest.fn().mockResolvedValue([]);
    const jira = jest.fn().mockResolvedValue([]);
    const filesystem = jest.fn().mockResolvedValue([snippet('fs-0', 'filesystem')]);
    const svc = makeService(confluence, jira, filesystem);

    const result = await svc.fanOut('q', { sources: ['filesystem'] });
    expect(confluence).not.toHaveBeenCalled();
    expect(jira).not.toHaveBeenCalled();
    expect(filesystem).toHaveBeenCalledTimes(1);
    expect(result.snippets).toHaveLength(1);
    expect(result.latencies.confluence).toBeUndefined();
    expect(result.latencies.filesystem).not.toBeNull();
  });

  it('fanOutObservable emits per-agent fetching → done|skipped events', async () => {
    const confluence = jest.fn().mockResolvedValue([snippet('conf-1', 'confluence')]);
    const jira = jest.fn().mockRejectedValue(new Error('connection refused'));
    const filesystem = jest.fn().mockResolvedValue([snippet('fs-0', 'filesystem')]);
    const svc = makeService(confluence, jira, filesystem);

    const events: { phase: string; source: string; error?: string }[] = [];
    await new Promise<void>((resolve, reject) => {
      svc.fanOutObservable('q', { requestId: 'r-1' }).subscribe({
        next: (e) => events.push({ phase: e.phase, source: e.source, error: e.error }),
        complete: resolve,
        error: reject,
      });
    });

    // Three fetching events (one per agent) come first, synchronously.
    const fetching = events
      .filter((e) => e.phase.endsWith('.fetching'))
      .map((e) => e.source)
      .sort();
    expect(fetching).toEqual(['confluence', 'filesystem', 'jira']);
    // Then two .done and one .skipped.
    const done = events
      .filter((e) => e.phase.endsWith('.done'))
      .map((e) => e.source)
      .sort();
    expect(done).toEqual(['confluence', 'filesystem']);
    const skipped = events.find((e) => e.phase === 'agent.jira.skipped');
    expect(skipped?.error).toMatch(/connection refused/);
  });

  it('fanOutObservable forwards the abort signal to each agent', async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const capture = (s: any) => {
      seen.push(s.signal);
      return Promise.resolve([]);
    };
    const confluence = jest.fn().mockImplementation((_q, opts) => capture(opts));
    const jira = jest.fn().mockImplementation((_q, opts) => capture(opts));
    const filesystem = jest.fn().mockImplementation((_q, opts) => capture(opts));
    const svc = makeService(confluence, jira, filesystem);

    const ctrl = new AbortController();
    await new Promise<void>((resolve) => {
      svc
        .fanOutObservable('q', { signal: ctrl.signal })
        .subscribe({ complete: resolve, error: () => resolve() });
    });
    expect(seen).toHaveLength(3);
    for (const s of seen) {
      expect(s).toBe(ctrl.signal);
    }
  });

  it('maps timeout errors to the errors record', async () => {
    const confluence = jest
      .fn()
      .mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    const jira = jest.fn().mockResolvedValue([]);
    const filesystem = jest.fn().mockResolvedValue([]);
    const svc = makeService(confluence, jira, filesystem);

    const result = await svc.fanOut('q');
    expect(result.errors.confluence).toMatch(/timeout/);
    expect(result.snippets).toHaveLength(0);
  });
});
