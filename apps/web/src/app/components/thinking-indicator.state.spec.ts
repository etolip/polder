/**
 * `ThinkingIndicatorComponent` — linked state resets.
 *
 * The stall dots and the custom-words rotation are `linkedSignal`s: a new
 * phase (or a fresh activation) drops the dots, a new words list starts at
 * its first entry. The timers that advance them take seconds, so the tests
 * put the internal signals in an advanced state directly and assert what a
 * new input does to the visible label.
 *
 * Only portable test APIs (no fake clocks or runner-specific spies), so the
 * file runs under Karma and Vitest alike.
 */

import { type ComponentFixture, TestBed } from '@angular/core/testing';

import { ThinkingIndicatorComponent } from './thinking-indicator.component';

describe('ThinkingIndicatorComponent linked state', () => {
  let fixture: ComponentFixture<ThinkingIndicatorComponent>;

  function label(): string {
    const el = fixture.nativeElement.querySelector('.label-rotating') as HTMLElement | null;
    return el?.textContent?.trim() ?? '';
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ThinkingIndicatorComponent] });
    fixture = TestBed.createComponent(ThinkingIndicatorComponent);
    fixture.componentRef.setInput('active', true);
  });

  afterEach(() => fixture.destroy());

  it('drops the stall dots when the phase changes', () => {
    fixture.componentRef.setInput('phase', 'agent.confluence.fetching');
    fixture.detectChanges();
    fixture.componentInstance['dotVariant'].set(1);
    fixture.detectChanges();
    expect(label()).toBe('Searching Confluence.');

    fixture.componentRef.setInput('phase', 'agent.jira.fetching');
    fixture.detectChanges();

    expect(label()).toBe('Fetching Jira tickets...');
    expect(fixture.componentInstance['dotVariant']()).toBe(0);
  });

  it('keeps the dots while the phase stays the same', () => {
    fixture.componentRef.setInput('phase', 'fusion.start');
    fixture.detectChanges();
    fixture.componentInstance['dotVariant'].set(2);

    fixture.componentRef.setInput('phase', 'fusion.start');
    fixture.detectChanges();

    expect(label()).toBe('Combining answers..');
  });

  it('starts without dots when it is activated again', () => {
    fixture.componentRef.setInput('phase', 'fusion.start');
    fixture.detectChanges();
    fixture.componentInstance['dotVariant'].set(2);

    fixture.componentRef.setInput('active', false);
    fixture.detectChanges();
    fixture.componentRef.setInput('active', true);
    fixture.detectChanges();

    expect(label()).toBe('Combining answers...');
  });

  it('starts a new words list at its first entry', () => {
    fixture.componentRef.setInput('words', ['Reading…', 'Counting…', 'Weighing…']);
    fixture.detectChanges();
    fixture.componentInstance['wordsIndex'].set(2);
    fixture.detectChanges();
    expect(label()).toBe('Weighing…');

    fixture.componentRef.setInput('words', ['Opening…', 'Closing…']);
    fixture.detectChanges();

    expect(label()).toBe('Opening…');
  });
});
