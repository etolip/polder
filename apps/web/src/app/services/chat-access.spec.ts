/**
 * `ChatService` under roles and permissions:
 *   - without local chat the composer is blocked and nothing is sent;
 *   - a policy 403 on a question takes it back off the surface, shows the
 *     notice, hands the question back to the composer and — through the
 *     reported denial — loads the capabilities again.
 *
 * The gateway and threads are stubs; CapabilitiesService is real.
 */

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
  AccessDeniedBody,
  CapabilitiesResponse,
  EffectiveAccess,
  StreamEvent,
  ThreadDetailResponse,
} from '@polder-ai/shared-types';
import { EMPTY, type Observable, Subject, of, throwError } from 'rxjs';

import { ACCESS_DENIALS, AccessDeniedError } from './access.util';
import { ApiService } from './api.service';
import { ChatService } from './chat.service';
import { ThreadsService } from './threads.service';

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function access(
  features: Partial<EffectiveAccess['features']>,
  extra: Partial<EffectiveAccess> = {},
): EffectiveAccess {
  return {
    basis: 'role',
    roles: [{ id: 'r-1', label: 'Finance' }],
    sources: ['filesystem'],
    features: { localChat: false, documents: false, ...features },
    unavailable: [],
    ...extra,
  };
}

function caps(a?: EffectiveAccess): CapabilitiesResponse {
  return a ? { access: a } : {};
}

const DENIED: AccessDeniedBody = {
  statusCode: 403,
  code: 'feature_not_granted',
  message: 'server text',
  feature: 'localChat',
};

describe('ChatService — roles and permissions', () => {
  let capabilities: CapabilitiesResponse;
  let capabilityCalls: number;
  let stream: () => Observable<StreamEvent>;

  async function start(first: CapabilitiesResponse): Promise<ChatService> {
    capabilities = first;
    const svc = TestBed.inject(ChatService);
    TestBed.tick();
    await settle();
    return svc;
  }

  beforeEach(() => {
    capabilityCalls = 0;
    stream = () => new Subject<StreamEvent>().asObservable();
    const api: Pick<ApiService, 'getCapabilities' | 'streamChat'> = {
      getCapabilities: () => {
        capabilityCalls += 1;
        return of(capabilities);
      },
      streamChat: () => stream(),
    };
    const threads: Pick<
      ThreadsService,
      'activeThreadId' | 'loadDetail' | 'onChatDoneWithThread' | 'refresh'
    > = {
      activeThreadId: signal<string | null>(null).asReadonly(),
      loadDetail: (): Observable<ThreadDetailResponse> => EMPTY,
      onChatDoneWithThread: () => undefined,
      refresh: () => undefined,
    };
    TestBed.configureTestingModule({
      providers: [
        ChatService,
        { provide: ApiService, useValue: api },
        { provide: ThreadsService, useValue: threads },
      ],
    });
  });

  it('keeps the composer open without roles', async () => {
    const svc = await start(caps());
    expect(svc.askBlocked()).toBeNull();
  });

  it('blocks the composer and sends nothing when the role has no local chat', async () => {
    let localCalls = 0;
    stream = () => {
      localCalls += 1;
      return EMPTY;
    };
    // A role with documents only: the server switches documents off too (no_chat).
    const svc = await start(
      caps(access({}, { unavailable: [{ feature: 'documents', reason: 'no_chat' }] })),
    );

    expect(svc.askBlocked()).toEqual({ key: 'errors.access.ask_not_granted_documents' });
    svc.submit('May I?');
    expect(localCalls).toBe(0);
    expect(svc.messages()).toEqual([]);
  });

  it('says why when local chat is granted but unavailable', async () => {
    const svc = await start(
      caps(access({}, { unavailable: [{ feature: 'localChat', reason: 'no_sources' }] })),
    );
    expect(svc.askBlocked()).toEqual({ key: 'errors.access.ask_unavailable' });
  });

  it('takes a refused question back, explains it, restores it and reloads the role', async () => {
    const svc = await start(caps(access({ localChat: true })));
    const denials = TestBed.inject(ACCESS_DENIALS);
    // Like ApiService: report the denial, then fail with the typed error.
    stream = () => {
      denials.set({ seq: 1, body: DENIED });
      return throwError(() => new AccessDeniedError(DENIED));
    };
    // The role lost local questions meanwhile.
    capabilities = caps(access({}));

    svc.submit('What does the policy say about night shifts?');
    expect(svc.messages()).toEqual([]);
    expect(svc.streaming()).toBe(false);
    expect(svc.errorState()).toBeNull();
    expect(svc.accessNotice()).toEqual({
      code: 'feature_not_granted',
      text: {
        key: 'errors.access.feature_not_granted',
        params: { feature: { key: 'common.features.localChat' } },
      },
    });
    expect(svc.composerRestore()?.value).toBe('What does the policy say about night shifts?');

    // The reported denial loads the capabilities again; the UI adapts.
    TestBed.tick();
    await settle();
    expect(capabilityCalls).toBe(2);
    expect(svc.askBlocked()).toEqual({ key: 'errors.access.ask_not_granted' });
  });

  it('closes the notice on request, on the next question and on a new chat', async () => {
    const svc = await start(caps(access({ localChat: true })));
    const body: AccessDeniedBody = {
      statusCode: 403,
      code: 'source_not_granted',
      message: '',
      source: 'jira',
    };
    stream = () => throwError(() => new AccessDeniedError(body));

    svc.submit('Question');
    expect(svc.accessNotice()?.text).toEqual({
      key: 'errors.access.source_not_granted',
      params: { source: { key: 'common.sources.jira' } },
    });
    svc.dismissAccessNotice();
    expect(svc.accessNotice()).toBeNull();

    svc.submit('Question');
    const restored = svc.composerRestore();
    stream = () => new Subject<StreamEvent>().asObservable();
    svc.submit('Question');
    expect(svc.accessNotice()).toBeNull();
    // The restored text only ever moves on to a newer one.
    expect(svc.composerRestore()).toBe(restored);

    stream = () => throwError(() => new AccessDeniedError(body));
    svc.submit('Question');
    svc.clearForNewChat();
    expect(svc.accessNotice()).toBeNull();
  });
});
