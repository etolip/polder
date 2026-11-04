/**
 * Unit tests for `ConfirmDialogComponent`: the `open` model closes the
 * dialog on either choice (reporting `openChange` next to the existing
 * `confirm` / `cancel` outputs); focus starts on the cancel button, stays
 * inside on Tab and returns to the trigger on close; a static `title` on the
 * host does not leave a native tooltip behind.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks), so it runs unchanged under Karma/Jasmine and Vitest.
 */

import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ConfirmDialogComponent } from './confirm-dialog.component';

/** Uses the dialog the way the digest pages do: a static title attribute. */
@Component({
  imports: [ConfirmDialogComponent],
  template: `<pl-confirm-dialog
    title="Archive group?"
    message="Group Alpha will be switched off."
    [open]="true"
  />`,
})
class StaticTitleHostComponent {}

describe('ConfirmDialogComponent host title', () => {
  it('uses a static title as the heading without a native tooltip on the host', async () => {
    TestBed.configureTestingModule({ imports: [StaticTitleHostComponent] });
    const fixture = TestBed.createComponent(StaticTitleHostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const host = (fixture.nativeElement as HTMLElement).querySelector('pl-confirm-dialog')!;
    expect(host.hasAttribute('title')).toBe(false);
    expect(host.querySelector('.title')?.textContent?.trim()).toBe('Archive group?');
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe(
      'Archive group?',
    );
  });
});

describe('ConfirmDialogComponent', () => {
  let fixture: ComponentFixture<ConfirmDialogComponent>;
  let openChanges: boolean[];
  let confirmed: number;
  let cancelled: number;

  function root(): HTMLElement {
    return fixture.nativeElement as HTMLElement;
  }

  function button(label: string): HTMLButtonElement {
    const match = Array.from(root().querySelectorAll<HTMLButtonElement>('.actions button')).find(
      (b) => b.textContent?.trim() === label,
    );
    if (!match) {
      throw new Error(`no button "${label}"`);
    }
    return match;
  }

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [ConfirmDialogComponent] });
    fixture = TestBed.createComponent(ConfirmDialogComponent);
    fixture.componentRef.setInput('title', 'Archive group?');
    fixture.componentRef.setInput('message', 'Group Alpha will be switched off.');
    fixture.componentRef.setInput('confirmLabel', 'Archive');
    fixture.componentRef.setInput('open', true);
    openChanges = [];
    confirmed = 0;
    cancelled = 0;
    const dialog = fixture.componentInstance;
    dialog.open.subscribe((v) => openChanges.push(v));
    dialog.confirm.subscribe(() => confirmed++);
    dialog.cancel.subscribe(() => cancelled++);
    await render();
  });

  it('renders the title and message in a modal dialog', () => {
    const dialog = root().querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('Archive group?');
    expect(dialog.textContent).toContain('Group Alpha will be switched off.');
  });

  it('closes on confirm and reports openChange(false) plus confirm', async () => {
    button('Archive').click();
    await render();
    expect(openChanges).toEqual([false]);
    expect(confirmed).toBe(1);
    expect(cancelled).toBe(0);
    expect(root().querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes on Cancel and reports openChange(false) plus cancel', async () => {
    button('Cancel').click();
    await render();
    expect(openChanges).toEqual([false]);
    expect(cancelled).toBe(1);
    expect(confirmed).toBe(0);
  });

  it('cancels on a backdrop click but not on a click inside the dialog', async () => {
    (root().querySelector('[role="dialog"]') as HTMLElement).click();
    expect(cancelled).toBe(0);
    (root().querySelector('.backdrop') as HTMLElement).click();
    await render();
    expect(cancelled).toBe(1);
  });

  it('cancels once on Escape and ignores Escape while closed', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await render();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(cancelled).toBe(1);
    expect(openChanges).toEqual([false]);
  });

  it('describes the dialog with its message', () => {
    const dialog = root().querySelector('[role="dialog"]') as HTMLElement;
    const describedBy = dialog.getAttribute('aria-describedby') ?? '';
    expect(describedBy.length).toBeGreaterThan(0);
    expect(document.getElementById(describedBy)?.textContent).toBe(
      'Group Alpha will be switched off.',
    );
  });
});

describe('ConfirmDialogComponent focus', () => {
  let fixture: ComponentFixture<ConfirmDialogComponent>;
  let trigger: HTMLButtonElement;

  function button(label: string): HTMLButtonElement {
    const root = fixture.nativeElement as HTMLElement;
    const match = Array.from(root.querySelectorAll<HTMLButtonElement>('.actions button')).find(
      (b) => b.textContent?.trim() === label,
    );
    if (!match) {
      throw new Error(`no button "${label}"`);
    }
    return match;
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
    // The page control that opens the dialog ("Archiveren" in a group form).
    trigger = document.createElement('button');
    trigger.textContent = 'Archive';
    document.body.appendChild(trigger);
    trigger.focus();

    TestBed.configureTestingModule({ imports: [ConfirmDialogComponent] });
    fixture = TestBed.createComponent(ConfirmDialogComponent);
    fixture.componentRef.setInput('confirmLabel', 'Archive');
    await render();
    fixture.componentRef.setInput('open', true);
    await render();
  });

  afterEach(() => {
    trigger.remove();
  });

  it('starts on the cancel button, the safe choice', () => {
    expect(document.activeElement).toBe(button('Cancel'));
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    button('Archive').focus();
    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button('Cancel'));
    expect(tab(true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button('Archive'));
  });

  it('returns focus to the trigger after a choice', async () => {
    button('Cancel').click();
    await render();
    expect(document.activeElement).toBe(trigger);
  });

  it('leaves focus alone when the parent closes it while the user is elsewhere', async () => {
    const elsewhere = document.createElement('input');
    document.body.appendChild(elsewhere);
    try {
      elsewhere.focus();
      fixture.componentRef.setInput('open', false);
      await render();
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });
});
