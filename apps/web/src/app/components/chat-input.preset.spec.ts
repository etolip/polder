/**
 * Unit tests for `ChatInputComponent`'s text state: the `preset` input
 * resets the composer (linkedSignal) and focuses it after the render, and a
 * submit emits the trimmed text and clears it.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks), so it runs unchanged under Karma/Jasmine and Vitest.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ChatInputComponent } from './chat-input.component';

describe('ChatInputComponent preset and submit', () => {
  let fixture: ComponentFixture<ChatInputComponent>;

  function textarea(): HTMLTextAreaElement {
    return (fixture.nativeElement as HTMLElement).querySelector(
      '#pl-chat-input-textarea',
    ) as HTMLTextAreaElement;
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function type(text: string): void {
    const ta = textarea();
    ta.value = text;
    ta.dispatchEvent(new Event('input'));
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ChatInputComponent] });
    fixture = TestBed.createComponent(ChatInputComponent);
    fixture.componentRef.setInput('preset', { tick: 0, value: '' });
    await render();
  });

  it('leaves the composer empty and unfocused for the initial tick-0 preset', () => {
    expect(fixture.componentInstance.value()).toBe('');
    expect(document.activeElement).not.toBe(textarea());
  });

  it('writes a picked prompt into the composer and focuses it with the caret at the end', async () => {
    fixture.componentRef.setInput('preset', { tick: 1, value: 'What is the leave policy?' });
    await render();
    const ta = textarea();
    expect(ta.value).toBe('What is the leave policy?');
    expect(document.activeElement).toBe(ta);
    expect(ta.selectionStart).toBe(ta.value.length);
    expect(ta.selectionEnd).toBe(ta.value.length);
  });

  it('re-applies the same prompt when it is picked again after local edits', async () => {
    fixture.componentRef.setInput('preset', { tick: 1, value: 'Onboarding' });
    await render();
    type('Onboarding of interns');
    await render();
    expect(fixture.componentInstance.value()).toBe('Onboarding of interns');

    fixture.componentRef.setInput('preset', { tick: 2, value: 'Onboarding' });
    await render();
    expect(fixture.componentInstance.value()).toBe('Onboarding');
    expect(textarea().value).toBe('Onboarding');
  });

  it('keeps typed text while the preset does not change', async () => {
    type('Own question');
    await render();
    fixture.componentRef.setInput('disabled', false);
    await render();
    expect(textarea().value).toBe('Own question');
  });

  it('submits the trimmed text on Enter and clears the composer', async () => {
    const sent: string[] = [];
    fixture.componentInstance.submitQuestion.subscribe((q) => sent.push(q));
    type('  How do I request leave?  ');
    await render();

    textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await render();

    expect(sent).toEqual(['How do I request leave?']);
    expect(fixture.componentInstance.value()).toBe('');
    expect(textarea().value).toBe('');
  });

  it('keeps Shift+Enter for a newline instead of submitting', async () => {
    const sent: string[] = [];
    fixture.componentInstance.submitQuestion.subscribe((q) => sent.push(q));
    type('First line');
    await render();

    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, cancelable: true });
    textarea().dispatchEvent(event);

    expect(sent).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });
});
