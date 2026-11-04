/**
 * Signal-based store for the user's chat threads.
 *
 * Wraps the thread CRUD endpoints from {@link ApiService} and exposes a
 * deterministic, sorted-by-`updatedAt`-desc view to the sidebar.
 *
 * Lifecycle:
 *   - `loadThreads()` is called once on bootstrap and then re-called by
 *     {@link ChatService} whenever a streaming `done` event carries a
 *     `thread` payload (a new message was persisted, the BE may have created
 *     a thread + bumped `updatedAt`).
 *   - `selectThread(id)` only updates the `activeThreadId` signal. Loading
 *     the message history into the chat surface is owned by `ChatService`,
 *     whose resource follows `activeThreadId` (via `loadDetail(id)`).
 *   - A list load that failed is repeated once when the gateway comes back
 *     after an outage the connectivity poll saw.
 *
 * Errors are surfaced via the `error` signal but never crash the FE — the
 * sidebar gracefully falls back to whatever list it last managed to load.
 */

import { Service, computed, inject, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { Observable, catchError, tap, throwError } from 'rxjs';
import type {
  CreateThreadResponse,
  ListThreadsResponse,
  Thread,
  ThreadDetailResponse,
} from '@polder-ai/shared-types';

import { ApiService } from './api.service';
import { onGatewayReconnect } from './gateway-reconnect.util';

@Service()
export class ThreadsService {
  private readonly api = inject(ApiService);
  private readonly transloco = inject(TranslocoService);

  private readonly _threads = signal<Thread[]>([]);
  private readonly _activeThreadId = signal<string | null>(null);
  private readonly _loading = signal<boolean>(false);
  private readonly _error = signal<string | null>(null);
  /** True when the last list load failed; a gateway comeback loads it again. */
  private listFailed = false;

  /** Threads sorted by `updatedAt` desc (most recent first). */
  readonly threads = computed(() => [...this._threads()].sort((a, b) => b.updatedAt - a.updatedAt));
  readonly activeThreadId = this._activeThreadId.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();

  constructor() {
    // Loaded while the gateway was down: once it is back, load the list
    // again, so the sidebar fills without a page reload.
    onGatewayReconnect(() => {
      if (this.listFailed && !this._loading()) {
        this.loadThreads();
      }
    });
  }

  /* -------------------------------------------------------------- store ops */

  /**
   * Fetches the current thread list and replaces the in-memory store with
   * it. A failed load (the gateway is down, or throttles a refresh after an
   * answer) keeps the list as it was and reports the failure via `error`.
   */
  loadThreads(): void {
    this._loading.set(true);
    this._error.set(null);
    this.api.listThreads().subscribe({
      next: (res: ListThreadsResponse) => {
        this.listFailed = false;
        this._threads.set(res.threads ?? []);
        this._loading.set(false);
      },
      error: (err: unknown) => {
        this.listFailed = true;
        this._error.set(this.describe(err));
        this._loading.set(false);
      },
    });
  }

  /** Alias for ChatService side-effects after a `done` event. */
  refresh(): void {
    this.loadThreads();
  }

  /** Selects a thread (FE-only state — does not load detail). */
  selectThread(id: string | null): void {
    this._activeThreadId.set(id);
  }

  /** Creates a new thread on the BE; selects it on success. */
  createThread(title?: string): Observable<Thread> {
    return new Observable<Thread>((subscriber) => {
      this.api
        .createThread(title ? { title } : {})
        .pipe(
          catchError((err: unknown) => {
            const msg = this.describe(err);
            this._error.set(msg);
            return throwError(() => new Error(msg));
          }),
        )
        .subscribe({
          next: (res: CreateThreadResponse) => {
            const t = res.thread;
            this._threads.update((arr) => [t, ...arr.filter((x) => x.id !== t.id)]);
            this._activeThreadId.set(t.id);
            subscriber.next(t);
            subscriber.complete();
          },
          error: (err) => subscriber.error(err),
        });
    });
  }

  /** Renames a thread; optimistic local update, rolls back on failure. */
  renameThread(id: string, title: string): Observable<void> {
    const prev = this._threads();
    this._threads.update((arr) =>
      arr.map((t) => (t.id === id ? { ...t, title, updatedAt: Date.now() } : t)),
    );
    return new Observable<void>((subscriber) => {
      this.api
        .renameThread(id, { title })
        .pipe(
          catchError((err: unknown) => {
            this._threads.set(prev);
            const msg = this.describe(err);
            this._error.set(msg);
            return throwError(() => new Error(msg));
          }),
        )
        .subscribe({
          next: () => {
            subscriber.next();
            subscriber.complete();
          },
          error: (err) => subscriber.error(err),
        });
    });
  }

  /** Deletes a thread; optimistic local update, rolls back on failure. */
  deleteThread(id: string): Observable<void> {
    const prev = this._threads();
    this._threads.update((arr) => arr.filter((t) => t.id !== id));
    if (this._activeThreadId() === id) {
      this._activeThreadId.set(null);
    }
    return new Observable<void>((subscriber) => {
      this.api
        .deleteThread(id)
        .pipe(
          catchError((err: unknown) => {
            this._threads.set(prev);
            const msg = this.describe(err);
            this._error.set(msg);
            return throwError(() => new Error(msg));
          }),
        )
        .subscribe({
          next: () => {
            subscriber.next();
            subscriber.complete();
          },
          error: (err) => subscriber.error(err),
        });
    });
  }

  /** Loads full detail for a thread (used by ChatService when switching). */
  loadDetail(id: string): Observable<ThreadDetailResponse> {
    return this.api.getThread(id).pipe(
      tap({
        next: (res) => {
          // The detail call also returns the canonical thread metadata; keep
          // the local cache in sync so e.g. messageCount stays accurate.
          this._threads.update((arr) => {
            const next = arr.filter((t) => t.id !== res.thread.id);
            return [res.thread, ...next];
          });
        },
        error: (err: unknown) => this._error.set(this.describe(err)),
      }),
    );
  }

  /**
   * Called by ChatService when a streaming `done` event arrives with a
   * `thread` payload. Selects the thread (no-op if already selected) and
   * refreshes the list so titles + updatedAt reflect the new turn.
   */
  onChatDoneWithThread(threadId: string): void {
    this._activeThreadId.set(threadId);
    this.refresh();
  }

  private describe(err: unknown): string {
    if (err && typeof err === 'object' && 'message' in err) {
      const msg = (err as { message?: unknown }).message;
      if (typeof msg === 'string') {
        return msg;
      }
    }
    return this.transloco.translate('errors.unknown');
  }
}
