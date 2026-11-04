/**
 * Tests for ThreadRelevanceService — the cross-encoder gate on threadSummary
 * injection. Covers the four code paths: empty summary, threshold disabled,
 * rerank service error, and the actual score-based decision (keep + drop).
 */

import { ConfigService } from '@nestjs/config';

import type { RerankClient } from '../rerank/rerank.client';
import type { RerankResponse } from '../rerank/rerank.types';

import { ThreadRelevanceService } from './thread-relevance.service';

function svc(opts: {
  threshold: number;
  rerank?: { ranked: { id: string; score: number }[] } | Error;
}): { service: ThreadRelevanceService; rerankSpy: jest.Mock } {
  const cfg = {
    get: jest.fn().mockReturnValue({ followupRelevanceThreshold: opts.threshold }),
  } as unknown as ConfigService;
  const rerankSpy = jest.fn();
  if (opts.rerank instanceof Error) {
    rerankSpy.mockRejectedValue(opts.rerank);
  } else if (opts.rerank) {
    rerankSpy.mockResolvedValue(opts.rerank as RerankResponse);
  } else {
    rerankSpy.mockResolvedValue({ ranked: [] });
  }
  const rerankClient = { rerank: rerankSpy } as unknown as RerankClient;
  return { service: new ThreadRelevanceService(cfg, rerankClient), rerankSpy };
}

describe('ThreadRelevanceService.filter', () => {
  it('passes through when summary is empty or whitespace', async () => {
    const { service, rerankSpy } = svc({ threshold: 5 });
    expect(await service.filter('q', undefined)).toBeUndefined();
    expect(await service.filter('q', '')).toBe('');
    expect(await service.filter('q', '   ')).toBe('   ');
    expect(rerankSpy).not.toHaveBeenCalled();
  });

  it('passes through when threshold is 0 (disabled)', async () => {
    const { service, rerankSpy } = svc({ threshold: 0 });
    expect(await service.filter('q', 'prior turn')).toBe('prior turn');
    expect(rerankSpy).not.toHaveBeenCalled();
  });

  it('keeps the summary when score >= threshold', async () => {
    const { service } = svc({
      threshold: 0.5,
      rerank: { ranked: [{ id: 'thread-summary', score: 1.2 }] },
    });
    expect(await service.filter('q', 'prior turn')).toBe('prior turn');
  });

  it('drops the summary when score < threshold', async () => {
    const { service } = svc({
      threshold: 0.5,
      rerank: { ranked: [{ id: 'thread-summary', score: 0.1 }] },
    });
    expect(await service.filter('q', 'prior turn')).toBeUndefined();
  });

  it('keeps the summary when rerank service returns empty (no ranking)', async () => {
    const { service } = svc({ threshold: 0.5, rerank: { ranked: [] } });
    expect(await service.filter('q', 'prior turn')).toBe('prior turn');
  });

  it('keeps the summary when rerank service throws (degraded sidecar)', async () => {
    const { service } = svc({ threshold: 0.5, rerank: new Error('boom') });
    expect(await service.filter('q', 'prior turn')).toBe('prior turn');
  });
});
