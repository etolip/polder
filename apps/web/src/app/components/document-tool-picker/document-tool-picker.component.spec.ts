/**
 * Unit tests for `DocumentToolPickerComponent`.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { DocumentTool } from '@polder-ai/shared-types';

import { DocumentToolPickerComponent } from './document-tool-picker.component';

const PDF_TOOL: DocumentTool = {
  id: 'pdf-origin',
  label: 'Determine countries of origin and shipment',
  description: 'Detects ISO countries.',
  supportedMime: ['application/pdf'],
  kind: 'deterministic',
  estimatedSeconds: 5,
  extractionVersion: 1,
};

const IMAGE_TOOL: DocumentTool = {
  id: 'image-thing',
  label: 'Only works for images',
  description: 'Not for PDF.',
  supportedMime: ['image/png'],
  kind: 'deterministic',
  estimatedSeconds: 3,
  extractionVersion: 1,
};

describe('DocumentToolPickerComponent', () => {
  let fixture: ComponentFixture<DocumentToolPickerComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentToolPickerComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(DocumentToolPickerComponent);
  });

  it('renders nothing when closed', () => {
    fixture.componentRef.setInput('open', false);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput('file', null);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="tool-picker"]')).toBeFalsy();
  });

  it('renders the tool list when open', () => {
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('tools', [PDF_TOOL, IMAGE_TOOL]);
    fixture.componentRef.setInput(
      'file',
      new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' }),
    );
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.tool-row');
    expect(rows.length).toBe(2);
    const incompatible = fixture.nativeElement.querySelector(
      '[data-testid="tool-row-image-thing"]',
    ) as HTMLButtonElement;
    expect(incompatible.disabled).toBe(true);
    const compatible = fixture.nativeElement.querySelector(
      '[data-testid="tool-row-pdf-origin"]',
    ) as HTMLButtonElement;
    expect(compatible.disabled).toBe(false);
  });

  it('emits pick with the tool id on click', () => {
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput(
      'file',
      new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' }),
    );
    fixture.detectChanges();

    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((id: string) => picked.push(id));

    const btn = fixture.nativeElement.querySelector(
      '[data-testid="tool-row-pdf-origin"]',
    ) as HTMLButtonElement;
    btn.click();
    expect(picked).toEqual(['pdf-origin']);
  });

  it('emits cancel on Escape', () => {
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput(
      'file',
      new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' }),
    );
    fixture.detectChanges();

    let cancelled = 0;
    fixture.componentInstance.cancel.subscribe(() => (cancelled += 1));

    const evt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    document.dispatchEvent(evt);
    expect(cancelled).toBeGreaterThanOrEqual(1);
  });

  it('emits cancel when the backdrop is clicked', () => {
    fixture.componentRef.setInput('open', true);
    fixture.componentRef.setInput('tools', [PDF_TOOL]);
    fixture.componentRef.setInput(
      'file',
      new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' }),
    );
    fixture.detectChanges();

    let cancelled = 0;
    fixture.componentInstance.cancel.subscribe(() => (cancelled += 1));

    const backdrop = fixture.nativeElement.querySelector(
      '[data-testid="tool-picker-backdrop"]',
    ) as HTMLButtonElement;
    backdrop.click();
    expect(cancelled).toBe(1);
  });
});
