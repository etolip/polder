/**
 * Connectivity service.
 *
 * Tests cover:
 *   - probeOnce flips `online` based on fetch result
 *   - 5xx counts as offline
 *   - TypeError (network down) counts as offline
 *   - showOfflineBanner stays false until the first probe completes
 */

import { TestBed } from '@angular/core/testing';

import { ConnectivityService } from './connectivity.service';

describe('ConnectivityService', () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function build(): ConnectivityService {
    TestBed.configureTestingModule({});
    const svc = TestBed.inject(ConnectivityService);
    svc.pause();
    return svc;
  }

  it('reports online and probed=true after a successful probe', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    const svc = build();
    await svc.probeOnce();
    expect(svc.online()).toBe(true);
    expect(svc.probed()).toBe(true);
    expect(svc.showOfflineBanner()).toBe(false);
  });

  it('flips offline on 5xx', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 503 }));
    const svc = build();
    await svc.probeOnce();
    expect(svc.online()).toBe(false);
    expect(svc.showOfflineBanner()).toBe(true);
  });

  it('flips offline when fetch rejects', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const svc = build();
    await svc.probeOnce();
    expect(svc.online()).toBe(false);
  });

  it('recovers to online on the next successful probe', async () => {
    // The constructor fires one auto-probe; sequence the spy so probe #1
    // (auto) and probe #2 (explicit) both fail, and probe #3 succeeds.
    const responses = [
      () => Promise.reject(new TypeError('boom')),
      () => Promise.reject(new TypeError('boom')),
      () => Promise.resolve(new Response('{}', { status: 200 })),
    ];
    let i = 0;
    globalThis.fetch = vi.fn(() => (responses[i++] ?? responses[responses.length - 1])());
    const svc = build();
    // Drain the auto-probe queued by the constructor.
    await Promise.resolve();
    await svc.probeOnce();
    expect(svc.online()).toBe(false);
    await svc.probeOnce();
    expect(svc.online()).toBe(true);
  });
});
