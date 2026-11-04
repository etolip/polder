/**
 * Dialog behaviour of `DocumentToolPickerComponent`: the `open` model closes
 * the picker on a pick or a cancel (reporting `openChange` next to the
 * existing outputs), and focus moves in on open, stays inside on Tab and
 * returns to the trigger on close. Tools that arrive after the picker opened
 * take focus from Cancel, unless the user already moved it.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks), so it runs unchanged under Karma/Jasmine and Vitest.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { DocumentTool } from '@polder-ai/shared-types';

import { DocumentToolPickerComponent } from './document-tool-picker.component';

const PDF_TOOL: DocumentTool = {
  id: 'pdf-origin',
  label: 'Country of origin',
  description: 'Finds countries of origin and shipment.',
  supportedMime: ['application/pdf'],
  kind: 'deterministic',
  estimatedSeconds: 8,
  extractionVersion: 1,
};

const PDF = new File([new Uint8Array(10)], 'quote.pdf', { type: 'application/pdf' });

describe('DocumentToolPickerComponent open model', () => {
  let fixture: ComponentFixture<DocumentToolPickerComponent>;
  let openChanges: boolean[];
  let picked: string[];
  let cancelled: number;

  function root(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [DocumentToolPickerComponent] });
    fixture = TestBed.createComponent(DocumentToolPickerComponent);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput('file', PDF);
    fixture.componentRef.setInput('open', true);
    openChanges = [];
    picked = [];
    cancelled = 0;
    const picker = fixture.componentInstance;
    picker.open.subscribe((v) => openChanges.push(v));
    picker.pick.subscribe((id) => picked.push(id));
    picker.cancel.subscribe(() => cancelled++);
    await render();
  });

  it('closes itself on Cancel and reports openChange(false) plus cancel', async () => {
    root().querySelector<HTMLButtonElement>('[data-testid="tool-picker-cancel"]')!.click();
    await render();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(openChanges).toEqual([false]);
    expect(cancelled).toBe(1);
    expect(root().querySelector('[data-testid="tool-picker"]')).toBeNull();
  });

  it('closes itself on a pick and reports openChange(false) plus the tool id', async () => {
    root().querySelector<HTMLButtonElement>('[data-testid="tool-row-pdf-origin"]')!.click();
    await render();
    expect(fixture.componentInstance.open()).toBe(false);
    expect(openChanges).toEqual([false]);
    expect(picked).toEqual(['pdf-origin']);
    expect(cancelled).toBe(0);
  });

  it('ignores Escape once closed, so a second press emits nothing', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(cancelled).toBe(1);
    expect(openChanges).toEqual([false]);
  });

  it('opens again when a one-way parent clears its flag on cancel and reopens', async () => {
    fixture.componentInstance.dismiss();
    await render();
    // What the chat page does: (cancel) clears its own flag, a later submit sets it again.
    fixture.componentRef.setInput('open', false);
    await render();
    fixture.componentRef.setInput('open', true);
    await render();
    expect(root().querySelector('[data-testid="tool-picker"]')).not.toBeNull();
  });
});

describe('DocumentToolPickerComponent focus', () => {
  const IMAGE_TOOL: DocumentTool = {
    ...PDF_TOOL,
    id: 'image-only',
    label: 'Images only',
    supportedMime: ['image/png'],
  };
  let fixture: ComponentFixture<DocumentToolPickerComponent>;
  let trigger: HTMLButtonElement;

  function q(selector: string): HTMLElement {
    const el = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(selector);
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

  function tab(shiftKey = false): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(event);
    return event;
  }

  beforeEach(async () => {
    // The composer stand-in that opens the picker.
    trigger = document.createElement('button');
    trigger.textContent = 'Send';
    document.body.appendChild(trigger);
    trigger.focus();

    TestBed.configureTestingModule({ imports: [DocumentToolPickerComponent] });
    fixture = TestBed.createComponent(DocumentToolPickerComponent);
    fixture.componentRef.setInput('tools', [IMAGE_TOOL, PDF_TOOL]);
    fixture.componentRef.setInput('file', PDF);
    await render();
    fixture.componentRef.setInput('open', true);
    await render();
  });

  afterEach(() => {
    trigger.remove();
  });

  it('focuses the first tool that fits the file, skipping disabled ones', () => {
    expect(document.activeElement).toBe(q('[data-testid="tool-row-pdf-origin"]'));
  });

  it('wraps Tab from Cancel to the first tool and Shift+Tab back', () => {
    q('[data-testid="tool-picker-cancel"]').focus();
    const forward = tab();
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q('[data-testid="tool-row-pdf-origin"]'));

    const backward = tab(true);
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q('[data-testid="tool-picker-cancel"]'));
  });

  it('pulls focus back into the sheet when it has escaped', () => {
    trigger.focus();
    tab();
    expect(document.activeElement).toBe(q('[data-testid="tool-row-pdf-origin"]'));
  });

  it('returns focus to the trigger once Escape has closed the picker', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await render();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('DocumentToolPickerComponent focus when the tools arrive after it opened', () => {
  const IMAGE_TOOL: DocumentTool = {
    ...PDF_TOOL,
    id: 'image-only',
    label: 'Images only',
    supportedMime: ['image/png'],
  };
  let fixture: ComponentFixture<DocumentToolPickerComponent>;
  let trigger: HTMLButtonElement;

  function q(selector: string): HTMLElement {
    const el = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(selector);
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

  async function toolsArrive(tools: DocumentTool[]): Promise<void> {
    fixture.componentRef.setInput('tools', tools);
    await render();
  }

  beforeEach(async () => {
    trigger = document.createElement('button');
    trigger.textContent = 'Send';
    document.body.appendChild(trigger);
    trigger.focus();

    // The chat page's state right after a quick submit: the picker is open,
    // the tool list is still loading.
    TestBed.configureTestingModule({ imports: [DocumentToolPickerComponent] });
    fixture = TestBed.createComponent(DocumentToolPickerComponent);
    fixture.componentRef.setInput('tools', []);
    fixture.componentRef.setInput('file', PDF);
    await render();
    fixture.componentRef.setInput('open', true);
    await render();
  });

  afterEach(() => {
    trigger.remove();
  });

  it('starts on Cancel while there is no tool to pick', () => {
    expect(document.activeElement).toBe(q('[data-testid="tool-picker-cancel"]'));
  });

  it('moves focus to the first tool that fits the file once the list arrives', async () => {
    await toolsArrive([IMAGE_TOOL, PDF_TOOL]);

    expect(document.activeElement).toBe(q('[data-testid="tool-row-pdf-origin"]'));
  });

  it('stays on Cancel when none of the arrived tools fits the file', async () => {
    await toolsArrive([IMAGE_TOOL]);

    expect(document.activeElement).toBe(q('[data-testid="tool-picker-cancel"]'));
  });

  it('leaves focus where the user moved it', async () => {
    // A click on the sheet's text drops focus to the body.
    q('[data-testid="tool-picker-cancel"]').blur();

    await toolsArrive([PDF_TOOL]);

    expect(document.activeElement).toBe(document.body);
  });

  it('keeps focus on the tool when the list changes again', async () => {
    await toolsArrive([PDF_TOOL]);
    await toolsArrive([{ ...IMAGE_TOOL, supportedMime: ['application/pdf'] }, PDF_TOOL]);

    // The picker already moved focus once; the user now works from there.
    expect(document.activeElement).toBe(q('[data-testid="tool-row-pdf-origin"]'));
  });

  it('still returns focus to the trigger on close', async () => {
    await toolsArrive([PDF_TOOL]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await render();

    expect(document.activeElement).toBe(trigger);
  });

  it('does not take focus when the tools arrive after it closed', async () => {
    fixture.componentInstance.dismiss();
    await render();
    expect(document.activeElement).toBe(trigger);

    await toolsArrive([PDF_TOOL]);

    expect(document.activeElement).toBe(trigger);
  });
});
