/**
 * Focus handling of `ThreadSidebarComponent`'s inline edits: after the render
 * that swaps a row's controls, focus moves into the rename field or onto
 * "No", and back to the row (or its neighbour after a delete) once the edit
 * ends.
 *
 * Portable on purpose (plain describe/it/expect with hand-written stubs, no
 * runner-specific spies or clocks), so it runs unchanged under Karma/Jasmine
 * and Vitest.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { Thread } from '@polder-ai/shared-types';

import { ApiService } from '../../services/api.service';
import { ChatService } from '../../services/chat.service';
import { ThreadsService } from '../../services/threads.service';
import { ThreadSidebarComponent } from './thread-sidebar.component';

function thr(id: string, title: string, updatedAt: number): Thread {
  return { id, title, createdAt: 0, updatedAt, messageCount: 2 };
}

describe('ThreadSidebarComponent focus', () => {
  let fixture: ComponentFixture<ThreadSidebarComponent>;
  let renamed: [string, string][];
  let deleted: string[];

  function root(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function q<T extends HTMLElement>(selector: string): T {
    const el = root().querySelector<T>(selector);
    if (!el) {
      throw new Error(`nothing matches ${selector}`);
    }
    return el;
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function key(target: HTMLElement, name: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  }

  beforeEach(async () => {
    renamed = [];
    deleted = [];
    const threads = [thr('a', 'Alpha', 3), thr('b', 'Bravo', 2), thr('c', 'Charlie', 1)];
    const api: Partial<ApiService> = {
      listThreads: () => of({ threads }),
      renameThread: (id: string, body: { title: string }) => {
        renamed.push([id, body.title]);
        return of(thr(id, body.title, 4));
      },
      deleteThread: (id: string) => {
        deleted.push(id);
        return of(void 0);
      },
    };
    const chat: Partial<ChatService> = {
      clearForNewChat: () => undefined,
      loadThread: () => undefined,
    };
    TestBed.configureTestingModule({
      imports: [ThreadSidebarComponent],
      providers: [
        ThreadsService,
        { provide: ApiService, useValue: api },
        { provide: ChatService, useValue: chat },
      ],
    });
    fixture = TestBed.createComponent(ThreadSidebarComponent);
    await render();
  });

  it('focuses the rename field with the old title selected', async () => {
    q<HTMLButtonElement>('[data-testid="rename-btn-b"]').click();
    await render();
    const input = q<HTMLInputElement>('[data-testid="rename-input-b"]');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Bravo'.length);
  });

  it('commits on Enter and returns focus to the renamed row', async () => {
    q<HTMLButtonElement>('[data-testid="rename-btn-b"]').click();
    await render();
    const input = q<HTMLInputElement>('[data-testid="rename-input-b"]');
    input.value = 'Bravo 2';
    input.dispatchEvent(new Event('input'));
    key(input, 'Enter');
    await render();
    expect(renamed).toEqual([['b', 'Bravo 2']]);
    expect(document.activeElement).toBe(q('[data-testid="thread-row-b"] .thread-main'));
  });

  it('cancels on Escape without letting the key reach the page, and refocuses the row', async () => {
    let pageSawEscape = false;
    const pageListener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pageSawEscape = true;
      }
    };
    document.addEventListener('keydown', pageListener);
    try {
      q<HTMLButtonElement>('[data-testid="rename-btn-a"]').click();
      await render();
      key(q<HTMLInputElement>('[data-testid="rename-input-a"]'), 'Escape');
      await render();
    } finally {
      document.removeEventListener('keydown', pageListener);
    }
    expect(pageSawEscape).toBe(false);
    expect(renamed).toEqual([]);
    expect(root().querySelector('[data-testid="rename-input-a"]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-testid="thread-row-a"] .thread-main'));
  });

  it('moves focus to "No" in a labelled group when a delete is asked', async () => {
    q<HTMLButtonElement>('[data-testid="delete-btn-b"]').click();
    await render();
    expect(document.activeElement).toBe(q('[data-testid="confirm-no-b"]'));
    const group = q('[data-testid="confirm-b"]');
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-label')).toBe('Delete conversation Bravo?');
  });

  it('returns focus to the row when the delete is declined', async () => {
    q<HTMLButtonElement>('[data-testid="delete-btn-b"]').click();
    await render();
    q<HTMLButtonElement>('[data-testid="confirm-no-b"]').click();
    await render();
    expect(deleted).toEqual([]);
    expect(document.activeElement).toBe(q('[data-testid="thread-row-b"] .thread-main'));
  });

  it('moves focus to the row that takes the place of a deleted one', async () => {
    q<HTMLButtonElement>('[data-testid="delete-btn-b"]').click();
    await render();
    q<HTMLButtonElement>('[data-testid="confirm-yes-b"]').click();
    await render();
    expect(deleted).toEqual(['b']);
    expect(document.activeElement).toBe(q('[data-testid="thread-row-c"] .thread-main'));
  });

  it('falls back to the row above when the last row is deleted', async () => {
    q<HTMLButtonElement>('[data-testid="delete-btn-c"]').click();
    await render();
    q<HTMLButtonElement>('[data-testid="confirm-yes-c"]').click();
    await render();
    expect(document.activeElement).toBe(q('[data-testid="thread-row-b"] .thread-main'));
  });

  it('focuses the search field when the search opens', async () => {
    q<HTMLButtonElement>('[data-testid="search-toggle"]').click();
    await render();
    expect(document.activeElement).toBe(q('[data-testid="search-input"]'));
    expect(fixture.componentInstance.searchInputFocused()).toBe(true);
  });
});
