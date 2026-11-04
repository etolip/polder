/**
 * `ThreadSidebarComponent` formats "5 min ago" against the shared minute
 * clock, so the labels move when the clock ticks, with no other re-render.
 *
 * Portable on purpose (plain describe/it/expect with hand-written stubs, no
 * runner-specific spies or clocks), so it runs unchanged under Karma/Jasmine
 * and Vitest.
 */

import { type WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { Thread } from '@polder-ai/shared-types';

import { ApiService } from '../../services/api.service';
import { ChatService } from '../../services/chat.service';
import { ClockService } from '../../services/clock.service';
import { ThreadsService } from '../../services/threads.service';
import { ThreadSidebarComponent } from './thread-sidebar.component';

const T0 = Date.UTC(2026, 8, 25, 12, 0, 0);

describe('ThreadSidebarComponent relative times', () => {
  let fixture: ComponentFixture<ThreadSidebarComponent>;
  let clockNow: WritableSignal<number>;

  function label(id: string): string {
    const meta = (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="thread-row-${id}"] .meta`,
    );
    return meta?.textContent?.trim() ?? '';
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    clockNow = signal(T0);
    const threads: Thread[] = [
      { id: 'fresh', title: 'Just started', createdAt: 0, updatedAt: T0 - 30_000, messageCount: 2 },
      { id: 'old', title: 'Leave', createdAt: 0, updatedAt: T0 - 3 * 3_600_000, messageCount: 6 },
    ];
    const api: Partial<ApiService> = { listThreads: () => of({ threads }) };
    const chat: Partial<ChatService> = {
      clearForNewChat: () => undefined,
      loadThread: () => undefined,
    };
    const clock: Partial<ClockService> = { minuteTick: () => clockNow.asReadonly() };
    TestBed.configureTestingModule({
      imports: [ThreadSidebarComponent],
      providers: [
        ThreadsService,
        { provide: ApiService, useValue: api },
        { provide: ChatService, useValue: chat },
        { provide: ClockService, useValue: clock },
      ],
    });
    fixture = TestBed.createComponent(ThreadSidebarComponent);
    await render();
  });

  it('formats against the clock rather than the wall time', () => {
    expect(label('fresh')).toBe('Just now');
    expect(label('old')).toBe('3 hours ago');
  });

  it('moves the labels when the minute clock ticks', async () => {
    clockNow.set(T0 + 5 * 60_000);
    await render();
    expect(label('fresh')).toBe('5 min ago');
    expect(label('old')).toBe('3 hours ago');

    clockNow.set(T0 + 26 * 3_600_000);
    await render();
    expect(label('fresh')).toBe('Yesterday');
  });
});
