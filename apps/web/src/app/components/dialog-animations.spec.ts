/**
 * The modal dialogs animate in and out with `animate.enter` /
 * `animate.leave`. TestBed turns those off by default, so this spec turns
 * them on and checks that a closed dialog still leaves the DOM: in a real
 * browser once its leave animation has ended, in jsdom (no Web Animations)
 * right away.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks), so it runs unchanged under Karma/Jasmine and Vitest.
 */

import type { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { DocumentTool } from '@polder-ai/shared-types';

import { ConfirmDialogComponent } from './confirm-dialog.component';
import { DocumentToolPickerComponent } from './document-tool-picker/document-tool-picker.component';

const PDF_TOOL: DocumentTool = {
  id: 'pdf-origin',
  label: 'Country of origin',
  description: 'Finds countries of origin and shipment.',
  supportedMime: ['application/pdf'],
  kind: 'deterministic',
  estimatedSeconds: 8,
  extractionVersion: 1,
};

function create<T>(component: Type<T>): ComponentFixture<T> {
  TestBed.configureTestingModule({ imports: [component], animationsEnabled: true });
  return TestBed.createComponent(component);
}

async function render<T>(fixture: ComponentFixture<T>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

/** Polls (re-rendering) until nothing matches `selector`, for at most two seconds. */
async function waitUntilGone<T>(fixture: ComponentFixture<T>, selector: string): Promise<boolean> {
  const root = fixture.nativeElement as HTMLElement;
  const start = Date.now();
  while (Date.now() - start < 2000) {
    fixture.detectChanges();
    if (!root.querySelector(selector)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return !root.querySelector(selector);
}

describe('Dialog leave animations', () => {
  it('removes the confirm dialog and its backdrop after a cancel', async () => {
    const fixture = create(ConfirmDialogComponent);
    fixture.componentRef.setInput('open', true);
    await render(fixture);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')).not.toBeNull();

    fixture.componentInstance.onCancel();
    expect(await waitUntilGone(fixture, '.backdrop')).toBe(true);
    expect(await waitUntilGone(fixture, '[role="dialog"]')).toBe(true);
  });

  it('removes the tool picker sheet and backdrop after Escape', async () => {
    const fixture = create(DocumentToolPickerComponent);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput('open', true);
    await render(fixture);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await waitUntilGone(fixture, '[data-testid="tool-picker"]')).toBe(true);
    expect(await waitUntilGone(fixture, '[data-testid="tool-picker-backdrop"]')).toBe(true);
  });
});
