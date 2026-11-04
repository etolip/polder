/**
 * Reloading after the gateway comes back.
 *
 * The capabilities, the thread list and the identity (whoami) load once at
 * start-up. When that happened while the gateway was down, they load again
 * once the connectivity poll reaches it after finding it down — once per
 * comeback, and only what failed, so nothing that already loaded is asked
 * for twice.
 *
 * The real ConnectivityService runs against a stubbed global fetch (the
 * /healthz answer), its timer paused; ApiService is a plain stub counting
 * calls; whoami goes through HttpTestingController.
 *
 * Portable on purpose: plain stubs, no runner-specific spies or clocks.
 */

import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  CapabilitiesResponse,
  ListThreadsResponse,
  WhoAmIResponse,
} from '@polder-ai/shared-types';
import { Observable, of, throwError } from 'rxjs';

import { environment } from '../../environments/environment';
import { ApiService } from './api.service';
import { CapabilitiesService } from './capabilities.service';
import { ConnectivityService } from './connectivity.service';
import { GATEWAY_RECONNECTS } from './gateway-reconnect.util';
import { IdentityService } from './identity.service';
import { ThreadsService } from './threads.service';

const WHOAMI_URL = `${environment.apiBaseUrl}/api/whoami`;
const STORAGE_KEY = 'polder.uid';
/** Without roles: a comeback reloads only what failed. */
const CAPS_ON: CapabilitiesResponse = {};
const THREADS: ListThreadsResponse = {
  threads: [{ id: 't-1', title: 'Leave', createdAt: 1, updatedAt: 2, messageCount: 2 }],
};

/** Lets promises, the resource hand-over and fetch settle. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('reloading after the gateway comes back', () => {
  const realFetch = globalThis.fetch;
  let gatewayUp: boolean;
  let capsCalls: number;
  let threadsCalls: number;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem(STORAGE_KEY);
    gatewayUp = false;
    capsCalls = 0;
    threadsCalls = 0;
    // Only /healthz goes over fetch() here.
    globalThis.fetch = (async () => {
      if (!gatewayUp) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{"status":"ok"}', { status: 200 });
    }) as typeof fetch;
    const down = (): Observable<never> => throwError(() => new Error('gateway down'));
    const api: Pick<ApiService, 'getCapabilities' | 'listThreads'> = {
      getCapabilities: () => {
        capsCalls++;
        return gatewayUp ? of(CAPS_ON) : down();
      },
      listThreads: () => {
        threadsCalls++;
        return gatewayUp ? of(THREADS) : down();
      },
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: ApiService, useValue: api },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    globalThis.fetch = realFetch;
    localStorage.removeItem(STORAGE_KEY);
  });

  /** The poller, without its 10 s timer; its first probe has settled. */
  async function poller(): Promise<ConnectivityService> {
    const connectivity = TestBed.inject(ConnectivityService);
    connectivity.pause();
    await settle();
    return connectivity;
  }

  /** Runs the effects, and whatever loads they start, until things settle. */
  async function runEffects(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      TestBed.tick();
      await settle();
    }
  }

  /** Start-up with the gateway down: every first load fails. */
  async function startDown(): Promise<{
    caps: CapabilitiesService;
    threads: ThreadsService;
    identity: IdentityService;
    connectivity: ConnectivityService;
  }> {
    const identity = TestBed.inject(IdentityService);
    http.expectOne(WHOAMI_URL).error(new ProgressEvent('network'));
    const caps = TestBed.inject(CapabilitiesService);
    const threads = TestBed.inject(ThreadsService);
    threads.loadThreads();
    const connectivity = await poller();
    await runEffects();
    expect(connectivity.online()).toBe(false);
    expect(threads.threads()).toEqual([]);
    expect([capsCalls, threadsCalls]).toEqual([1, 1]);
    return { caps, threads, identity, connectivity };
  }

  it('loads the capabilities, the thread list and the identity again once the gateway is back', async () => {
    const { threads, identity, connectivity } = await startDown();

    gatewayUp = true;
    await connectivity.probeOnce();
    await runEffects();
    http.expectOne(WHOAMI_URL).flush({ userId: 'uid-back', newIdentity: true } as WhoAmIResponse);
    await settle();

    expect([capsCalls, threadsCalls]).toEqual([2, 2]);
    expect(threads.threads().map((t) => t.id)).toEqual(['t-1']);
    expect(identity.userId()).toBe('uid-back');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('uid-back');
  });

  it('loads them once per comeback, not on every probe that reaches the gateway', async () => {
    const { connectivity } = await startDown();
    gatewayUp = true;
    await connectivity.probeOnce();
    await runEffects();
    http.expectOne(WHOAMI_URL).flush({ userId: 'uid-back', newIdentity: false } as WhoAmIResponse);
    await settle();

    await connectivity.probeOnce();
    await connectivity.probeOnce();
    await runEffects();

    expect([capsCalls, threadsCalls]).toEqual([2, 2]);
    http.expectNone(WHOAMI_URL);
  });

  it('asks nothing again after a later outage when everything had loaded', async () => {
    gatewayUp = true;
    TestBed.inject(IdentityService);
    http.expectOne(WHOAMI_URL).flush({ userId: 'uid-1', newIdentity: false } as WhoAmIResponse);
    TestBed.inject(CapabilitiesService);
    TestBed.inject(ThreadsService).loadThreads();
    const connectivity = await poller();
    await runEffects();
    expect([capsCalls, threadsCalls]).toEqual([1, 1]);

    gatewayUp = false;
    await connectivity.probeOnce();
    gatewayUp = true;
    await connectivity.probeOnce();
    await runEffects();

    expect(TestBed.inject(GATEWAY_RECONNECTS)()).toBe(1);
    expect([capsCalls, threadsCalls]).toEqual([1, 1]);
    http.expectNone(WHOAMI_URL);
  });

  it('tries again at the next comeback when the gateway fails again in between', async () => {
    const { connectivity } = await startDown();
    // Back, but the capabilities call still fails; whoami and threads too.
    gatewayUp = true;
    await connectivity.probeOnce();
    gatewayUp = false;
    await runEffects();
    http.expectOne(WHOAMI_URL).error(new ProgressEvent('network'));
    expect([capsCalls, threadsCalls]).toEqual([2, 2]);

    await connectivity.probeOnce();
    gatewayUp = true;
    await connectivity.probeOnce();
    await runEffects();
    http.expectOne(WHOAMI_URL).flush({ userId: 'uid-3', newIdentity: false } as WhoAmIResponse);
    await settle();

    expect([capsCalls, threadsCalls]).toEqual([3, 3]);
  });

  describe('ConnectivityService counts comebacks', () => {
    it('only when a probe reaches the gateway after one found it down', async () => {
      const reconnects = TestBed.inject(GATEWAY_RECONNECTS);
      gatewayUp = true;
      const connectivity = await poller();
      // The first probe reaching the gateway is no comeback.
      expect(connectivity.probed()).toBe(true);
      expect(reconnects()).toBe(0);

      await connectivity.probeOnce();
      expect(reconnects()).toBe(0);

      gatewayUp = false;
      await connectivity.probeOnce();
      await connectivity.probeOnce();
      expect(reconnects()).toBe(0);

      gatewayUp = true;
      await connectivity.probeOnce();
      expect(reconnects()).toBe(1);
    });

    it('once for two probes that overlap (the poll and "Retry now")', async () => {
      const reconnects = TestBed.inject(GATEWAY_RECONNECTS);
      const connectivity = await poller();
      expect(connectivity.online()).toBe(false);

      gatewayUp = true;
      await Promise.all([connectivity.probeOnce(), connectivity.probeOnce()]);

      expect(reconnects()).toBe(1);
    });

    it('does not start the poller for the services that follow them', async () => {
      TestBed.inject(IdentityService);
      http.expectOne(WHOAMI_URL).error(new ProgressEvent('network'));
      TestBed.inject(CapabilitiesService);
      TestBed.inject(ThreadsService);
      let probes = 0;
      globalThis.fetch = (async () => {
        probes++;
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      await runEffects();

      expect(probes).toBe(0);
    });
  });
});
