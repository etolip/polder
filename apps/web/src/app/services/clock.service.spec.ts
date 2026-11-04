/**
 * Unit tests for `ClockService`: one minute timer shared by all consumers,
 * started by the first and cleared after the last one is destroyed.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks): the global timer functions are wrapped for the duration of each
 * test to count the one-minute intervals, then restored.
 */

import {
  EnvironmentInjector,
  createEnvironmentInjector,
  runInInjectionContext,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ClockService } from './clock.service';

describe('ClockService', () => {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  let minuteTimers: unknown[];
  let cleared: unknown[];

  beforeEach(() => {
    minuteTimers = [];
    cleared = [];
    globalThis.setInterval = ((handler: () => void, timeout?: number) => {
      const id = realSetInterval(handler, timeout);
      if (timeout === 60_000) {
        minuteTimers.push(id);
      }
      return id;
    }) as unknown as typeof setInterval;
    globalThis.clearInterval = ((id?: Parameters<typeof clearInterval>[0]) => {
      if (minuteTimers.includes(id)) {
        cleared.push(id);
      }
      realClearInterval(id);
    }) as unknown as typeof clearInterval;
  });

  afterEach(() => {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  });

  function consumer(): EnvironmentInjector {
    return createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  }

  it('starts one timer for several consumers and clears it after the last one', () => {
    const clock = TestBed.inject(ClockService);
    const a = consumer();
    const b = consumer();
    const now = runInInjectionContext(a, () => clock.minuteTick());
    runInInjectionContext(b, () => clock.minuteTick());

    expect(minuteTimers.length).toBe(1);
    expect(Math.abs(now() - Date.now())).toBeLessThan(5_000);

    a.destroy();
    expect(cleared.length).toBe(0);
    b.destroy();
    expect(cleared).toEqual(minuteTimers);
  });

  it('starts a fresh timer for a consumer that arrives after the clock stopped', () => {
    const clock = TestBed.inject(ClockService);
    const first = consumer();
    runInInjectionContext(first, () => clock.minuteTick());
    first.destroy();

    const second = consumer();
    runInInjectionContext(second, () => clock.minuteTick());
    expect(minuteTimers.length).toBe(2);
    second.destroy();
    expect(cleared.length).toBe(2);
  });
});
