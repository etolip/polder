/**
 * Component test for `ThreadSidebarComponent`.
 *
 * Stubs out `ApiService` (used transitively by `ThreadsService`) and
 * `ChatService` to keep the test isolated to the sidebar's UI behaviour:
 * rendering, click-to-select, search, inline rename, confirm-delete, empty
 * state.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Observable, Subject, of } from 'rxjs';
import type { Mocked } from 'vitest';
import type {
  CreateThreadResponse,
  ListThreadsResponse,
  Thread,
  ThreadDetailResponse,
} from '@polder-ai/shared-types';

import { ApiService } from '../../services/api.service';
import { ChatService } from '../../services/chat.service';
import { ThreadsService } from '../../services/threads.service';
import { ThreadSidebarComponent } from './thread-sidebar.component';

function thr(id: string, title: string, updatedAt = 0): Thread {
  return { id, title, createdAt: 0, updatedAt, messageCount: 0 };
}

/**
 * A computed font size in px. jsdom reports the declared value (e.g.
 * `0.78rem`) where a browser resolves it; the app keeps the default 16 px root.
 */
function fontSizePx(value: string): number {
  return value.endsWith('rem') ? parseFloat(value) * 16 : parseFloat(value);
}

describe('ThreadSidebarComponent', () => {
  let apiSpy: Mocked<
    Pick<ApiService, 'listThreads' | 'getThread' | 'createThread' | 'renameThread' | 'deleteThread'>
  >;
  let chatSpy: Mocked<Pick<ChatService, 'clearForNewChat' | 'loadThread'>>;
  let listSubject: Subject<ListThreadsResponse>;
  let fixture: ComponentFixture<ThreadSidebarComponent>;

  function setup(initial: Thread[]): ThreadSidebarComponent {
    listSubject = new Subject<ListThreadsResponse>();
    apiSpy = {
      listThreads: vi.fn(),
      getThread: vi.fn(),
      createThread: vi.fn(),
      renameThread: vi.fn(),
      deleteThread: vi.fn(),
    };
    apiSpy.listThreads.mockReturnValue(
      new Observable<ListThreadsResponse>((sub) => listSubject.subscribe(sub)),
    );
    apiSpy.getThread.mockReturnValue(
      of<ThreadDetailResponse>({ thread: thr('x', 'x'), messages: [] }),
    );
    apiSpy.renameThread.mockReturnValue(of(thr('x', 'x')));
    apiSpy.deleteThread.mockReturnValue(of(void 0));
    apiSpy.createThread.mockReturnValue(of<CreateThreadResponse>({ thread: thr('new', 'New') }));

    chatSpy = {
      clearForNewChat: vi.fn(),
      loadThread: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [ThreadSidebarComponent],
      providers: [
        ThreadsService,
        { provide: ApiService, useValue: apiSpy },
        { provide: ChatService, useValue: chatSpy },
      ],
    });
    fixture = TestBed.createComponent(ThreadSidebarComponent);
    const cmp = fixture.componentInstance;
    fixture.detectChanges();
    listSubject.next({ threads: initial });
    listSubject.complete();
    fixture.detectChanges();
    return cmp;
  }

  it('renders the threads from the service, sorted by updatedAt desc', () => {
    setup([thr('a', 'Alpha', 1), thr('b', 'Beta', 5)]);
    const titles = Array.from(fixture.nativeElement.querySelectorAll('.title')).map((el) =>
      (el as HTMLElement).textContent?.trim(),
    );
    expect(titles).toEqual(['Beta', 'Alpha']);
  });

  it('shows the empty state when there are no threads', () => {
    setup([]);
    const empty = fixture.nativeElement.querySelector('[data-testid="empty"]');
    expect(empty).toBeTruthy();
    expect(empty.textContent).toContain('No conversations yet');
  });

  it('clicking a thread row selects it via ThreadsService', () => {
    setup([thr('a', 'Alpha', 1)]);
    const threads = TestBed.inject(ThreadsService);
    const row = fixture.nativeElement.querySelector(
      '[data-testid="thread-row-a"] .thread-main',
    ) as HTMLButtonElement;
    row.click();
    expect(threads.activeThreadId()).toBe('a');
  });

  it('search input filters threads client-side by title', () => {
    const cmp = setup([thr('a', 'Alpha'), thr('b', 'Bravo')]);
    cmp.searchOpen.set(true);
    cmp.searchTerm.set('alp');
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.thread-row');
    expect(rows.length).toBe(1);
    expect((rows[0] as HTMLElement).textContent).toContain('Alpha');
  });

  it('filters as the user types in the search field, and starts empty again after closing', () => {
    const cmp = setup([thr('a', 'Alpha'), thr('b', 'Bravo')]);
    const root = fixture.nativeElement as HTMLElement;
    const searchInput = (): HTMLInputElement =>
      root.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    const toggle = root.querySelector('[data-testid="search-toggle"]') as HTMLButtonElement;
    toggle.click();
    fixture.detectChanges();

    searchInput().value = 'BRA';
    searchInput().dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(cmp.searchTerm()).toBe('BRA');
    const rows = root.querySelectorAll('.thread-row');
    expect(rows.length).toBe(1);
    expect((rows[0] as HTMLElement).textContent).toContain('Bravo');

    toggle.click();
    fixture.detectChanges();
    toggle.click();
    fixture.detectChanges();

    expect(searchInput().value).toBe('');
    expect(root.querySelectorAll('.thread-row').length).toBe(2);
  });

  it('shows a search term set in code in the field', () => {
    const cmp = setup([thr('a', 'Alpha')]);
    cmp.searchOpen.set(true);
    cmp.searchTerm.set('alp');
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector(
      '[data-testid="search-input"]',
    ) as HTMLInputElement;
    expect(input.value).toBe('alp');
  });

  it('rename: starts edit, commits on enter', () => {
    const cmp = setup([thr('a', 'Old')]);
    cmp.startRename(thr('a', 'Old'));
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector(
      '[data-testid="rename-input-a"]',
    ) as HTMLInputElement;
    expect(input).toBeTruthy();
    cmp.updateDraft('a', 'Better');
    cmp.commitRename(thr('a', 'Old'));
    expect(apiSpy.renameThread).toHaveBeenCalledWith('a', { title: 'Better' });
  });

  it('labels the search and rename inputs for assistive tech (not just a placeholder)', () => {
    const cmp = setup([thr('a', 'Onboarding')]);
    cmp.toggleSearch();
    cmp.startRename(thr('a', 'Onboarding'));
    fixture.detectChanges();
    const search = fixture.nativeElement.querySelector(
      '[data-testid="search-input"]',
    ) as HTMLInputElement;
    const rename = fixture.nativeElement.querySelector(
      '[data-testid="rename-input-a"]',
    ) as HTMLInputElement;
    expect(search.getAttribute('aria-label')).toBe('Search conversations by title');
    expect(rename.getAttribute('aria-label')).toBe('New title for conversation Onboarding');
  });

  it('delete: confirm-flow shows yes/no and calls delete on yes', () => {
    const cmp = setup([thr('a', 'A')]);
    cmp.askDelete(thr('a', 'A'));
    fixture.detectChanges();
    const yes = fixture.nativeElement.querySelector(
      '[data-testid="confirm-yes-a"]',
    ) as HTMLButtonElement;
    expect(yes).toBeTruthy();
    yes.click();
    expect(apiSpy.deleteThread).toHaveBeenCalledWith('a');
  });

  it("keeps every row's rename and delete icons in the tab order and the accessibility tree", () => {
    setup([thr('a', 'Alpha', 2), thr('b', 'Bravo', 1)]);
    TestBed.inject(ThreadsService).selectThread('a');
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const actions = (id: string): CSSStyleDeclaration =>
      getComputedStyle(
        root.querySelector(`[data-testid="thread-row-${id}"] .row-actions`) as HTMLElement,
      );

    for (const id of ['a', 'b']) {
      for (const kind of ['rename', 'delete']) {
        const button = root.querySelector(`[data-testid="${kind}-btn-${id}"]`) as HTMLButtonElement;
        expect(button.tabIndex).toBe(0);
        // Hidden from view at most: never display: none, visibility: hidden
        // or aria-hidden, which would drop it from Tab and browse mode.
        for (let el: HTMLElement | null = button; el && el !== root; el = el.parentElement) {
          expect(getComputedStyle(el).display).not.toBe('none');
          expect(getComputedStyle(el).visibility).not.toBe('hidden');
          expect(el.getAttribute('aria-hidden')).toBeNull();
        }
      }
    }
    // The active row shows its icons; an idle row only clips them out of view
    // (focus-within shows them again: jsdom has no :focus-within styles, so
    // the keyboard walk checks that in the browser).
    expect(actions('a').position).toBe('static');
    expect(actions('b').position).toBe('absolute');
    expect([actions('b').width, actions('b').overflow]).toEqual(['1px', 'hidden']);
  });

  it('"New chat" deselects active thread and resets the chat surface', () => {
    setup([thr('a', 'A')]);
    const threads = TestBed.inject(ThreadsService);
    threads.selectThread('a');
    const btn = fixture.nativeElement.querySelector(
      '[data-testid="new-chat-btn"]',
    ) as HTMLButtonElement;
    btn.click();
    expect(threads.activeThreadId()).toBeNull();
    expect(chatSpy.clearForNewChat).toHaveBeenCalled();
  });

  it('auto-focuses the search input when the toggle flips open', () => {
    const cmp = setup([thr('a', 'A')]);
    cmp.searchOpen.set(true);
    // The render adds the field; the afterRenderEffect that runs right after
    // it (part of the same detectChanges) focuses it.
    fixture.detectChanges();
    expect(cmp.searchInputFocused()).toBe(true);
    expect(document.activeElement).toBe(
      fixture.nativeElement.querySelector('[data-testid="search-input"]'),
    );
  });

  it('confirm-delete: spacing applies the upgraded padding + font-size + fade-in animation', () => {
    const cmp = setup([thr('a', 'A')]);
    cmp.askDelete(thr('a', 'A'));
    fixture.detectChanges();
    const yes = fixture.nativeElement.querySelector('[data-testid="confirm-yes-a"]') as HTMLElement;
    expect(yes).toBeTruthy();
    const yesStyle = getComputedStyle(yes);
    // 4px 10px = 4px top/bottom, 10px left/right.
    expect(yesStyle.paddingTop).toBe('4px');
    expect(yesStyle.paddingLeft).toBe('10px');
    expect(fontSizePx(yesStyle.fontSize)).toBeGreaterThanOrEqual(12);
    const confirm = fixture.nativeElement.querySelector('[data-testid="confirm-a"]') as HTMLElement;
    const cs = getComputedStyle(confirm);
    // Read the `animation` shorthand: jsdom does not expand it into
    // animation-name / animation-duration.
    expect(cs.animation).toContain('pl-confirm-fade-in');
    // Duration is 200 ms; computed style returns "0.2s" or "200ms".
    expect(cs.animation).toMatch(/(^|\s)(0\.2s|200ms)(\s|$)/);
  });

  it('relativeTime returns coarse Dutch labels', () => {
    const cmp = setup([]);
    expect(cmp.relativeTime(Date.now())).toBe('Just now');
    expect(cmp.relativeTime(Date.now() - 5 * 60_000)).toBe('5 min ago');
    expect(cmp.relativeTime(Date.now() - 26 * 3600_000)).toBe('Yesterday');
    expect(cmp.relativeTime(Date.now() - 3 * 86400_000)).toBe('3 days ago');
  });
});
