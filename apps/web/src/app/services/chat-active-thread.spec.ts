/**
 * Unit tests for how `ChatService` follows the active thread.
 *
 * The surface follows `ThreadsService.activeThreadId` with a resource (no
 * effect): selecting a thread loads its history, cancels an answer in flight
 * and aborts an older load; the thread a finished answer was saved to is not
 * reloaded; clearing the active thread elsewhere empties the surface; a
 * failed load keeps the conversation and reports the error.
 *
 * Portable on purpose: plain stubs, no runner-specific spies. The resource
 * loads when its effect runs (`TestBed.tick()`) and hands its value over
 * through a promise (`settle()`).
 */

import { type WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
  AskRequest,
  CapabilitiesResponse,
  StreamEvent,
  ThreadDetailResponse,
} from '@polder-ai/shared-types';
import { Observable, Subject, of } from 'rxjs';

import { ApiService } from './api.service';
import { ChatService } from './chat.service';
import { ThreadsService } from './threads.service';

const ALL_OFF: CapabilitiesResponse = {};

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function history(threadId: string, texts: string[]): ThreadDetailResponse {
  return {
    thread: {
      id: threadId,
      title: threadId,
      createdAt: 0,
      updatedAt: 0,
      messageCount: texts.length,
    },
    messages: texts.map((content, i) => ({
      id: `${threadId}-m${i}`,
      threadId,
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content,
      mode: 'local' as const,
      createdAt: i,
    })),
  };
}

describe('ChatService — following the active thread', () => {
  let active: WritableSignal<string | null>;
  /** One pending history load per thread id, in subscription order. */
  let loads: { id: string; answer: Subject<ThreadDetailResponse>; closed: boolean }[];
  let streams: { events: Subject<StreamEvent>; signal: AbortSignal }[];

  function load(id: string): { answer: Subject<ThreadDetailResponse>; closed: boolean } {
    const found = loads.find((l) => l.id === id);
    if (!found) {
      throw new Error(`no history load for ${id}`);
    }
    return found;
  }

  beforeEach(() => {
    active = signal<string | null>(null);
    loads = [];
    streams = [];
    const api: Pick<ApiService, 'getCapabilities' | 'streamChat'> = {
      getCapabilities: () => of(ALL_OFF),
      streamChat: (_req: AskRequest, abort: AbortSignal) => {
        const events = new Subject<StreamEvent>();
        streams.push({ events, signal: abort });
        return events.asObservable();
      },
    };
    const threads: Pick<
      ThreadsService,
      'activeThreadId' | 'loadDetail' | 'onChatDoneWithThread' | 'refresh'
    > = {
      activeThreadId: active.asReadonly(),
      loadDetail: (id: string) =>
        new Observable<ThreadDetailResponse>((subscriber) => {
          const entry = { id, answer: new Subject<ThreadDetailResponse>(), closed: false };
          loads.push(entry);
          const inner = entry.answer.subscribe(subscriber);
          return () => {
            entry.closed = true;
            inner.unsubscribe();
          };
        }),
      onChatDoneWithThread: (id: string) => active.set(id),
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

  it('loads the history of the thread that becomes active', async () => {
    const svc = TestBed.inject(ChatService);
    active.set('t1');
    TestBed.tick();

    expect(loads.map((l) => l.id)).toEqual(['t1']);
    expect(svc.loading()).toBe(true);

    load('t1').answer.next(history('t1', ['question', 'answer']));
    await settle();

    expect(svc.messages().map((m) => m.content)).toEqual(['question', 'answer']);
    expect(svc.loading()).toBe(false);
  });

  it('cancels an answer in flight when another thread opens', async () => {
    const svc = TestBed.inject(ChatService);
    svc.submit('hello');
    streams[0]!.events.next({ type: 'token', text: 'half' });

    active.set('t2');
    TestBed.tick();

    expect(streams[0]!.signal.aborted).toBe(true);
    expect(svc.streaming()).toBe(false);
    expect(svc.messages()[1]!.cancelled).toBe(true);
    expect(svc.messages()[1]!.content).toBe('half');
    expect(svc.loading()).toBe(true);

    load('t2').answer.next(history('t2', ['other question']));
    await settle();
    expect(svc.messages().map((m) => m.content)).toEqual(['other question']);
  });

  it('aborts an older load when a newer thread is selected', async () => {
    const svc = TestBed.inject(ChatService);
    active.set('t1');
    TestBed.tick();
    active.set('t2');
    TestBed.tick();

    expect(load('t1').closed).toBe(true);
    // A late answer for the thread the user left must not show up.
    load('t1').answer.next(history('t1', ['old']));
    load('t2').answer.next(history('t2', ['new']));
    await settle();

    expect(svc.messages().map((m) => m.content)).toEqual(['new']);
  });

  it('does not reload the thread a finished answer was just saved to', async () => {
    const svc = TestBed.inject(ChatService);
    svc.submit('hello');
    const events = streams[0]!.events;
    events.next({ type: 'token', text: 'answer' });
    events.next({
      type: 'done',
      citations: [],
      snippets: [],
      meta: { requestId: 'r', durationMs: 1, agentLatencies: {}, fusionLatencyMs: 1 },
      thread: { threadId: 't-new', messageId: 'm1' },
    });
    events.complete();

    TestBed.tick();
    await settle();

    expect(active()).toBe('t-new');
    expect(loads.length).toBe(0);
    expect(svc.messages().map((m) => m.content)).toEqual(['hello', 'answer']);
  });

  it('empties the surface when the active thread is cleared elsewhere', async () => {
    const svc = TestBed.inject(ChatService);
    active.set('t1');
    TestBed.tick();
    load('t1').answer.next(history('t1', ['question', 'answer']));
    await settle();
    expect(svc.messages().length).toBe(2);

    // e.g. the thread was deleted from the sidebar.
    active.set(null);
    TestBed.tick();
    // Straight to the empty surface, without a loading state in between.
    expect(svc.messages()).toEqual([]);
    expect(svc.loading()).toBe(false);
    await settle();

    expect(svc.messages()).toEqual([]);
    expect(svc.loading()).toBe(false);
    expect(loads.length).toBe(1);
  });

  it('keeps the conversation and reports the error when a thread fails to load', async () => {
    const svc = TestBed.inject(ChatService);
    active.set('t1');
    TestBed.tick();
    load('t1').answer.next(history('t1', ['question', 'answer']));
    await settle();

    active.set('t2');
    TestBed.tick();
    load('t2').answer.error(new Error('thread gone'));
    await settle();

    expect(svc.messages().map((m) => m.content)).toEqual(['question', 'answer']);
    expect(svc.error()).toBe('thread gone');
    expect(svc.loading()).toBe(false);
  });
});
