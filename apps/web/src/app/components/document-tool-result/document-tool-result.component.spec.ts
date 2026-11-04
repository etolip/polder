/**
 * Unit tests for `DocumentToolResultComponent`.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { PdfOriginResult } from '@polder-ai/shared-types';

import { DocumentToolResultComponent } from './document-tool-result.component';

function makeResult(overrides: Partial<PdfOriginResult> = {}): PdfOriginResult {
  return {
    toolId: 'pdf-origin',
    bestConfidence: 0.9,
    extractionVersion: 1,
    evidence: [
      { page: 1, confidence: 0.9, snippet: 'Country of origin: Germany' },
      { page: 2, confidence: 0.5, snippet: 'NL postal code 1234 AB' },
    ],
    payload: {
      originCountries: ['DE'],
      dispatchCountries: ['NL'],
    },
    ...overrides,
  };
}

describe('DocumentToolResultComponent', () => {
  let fixture: ComponentFixture<DocumentToolResultComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentToolResultComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(DocumentToolResultComponent);
  });

  it('renders origin + dispatch country chips with names in the UI language', () => {
    fixture.componentRef.setInput('result', makeResult());
    fixture.componentRef.setInput('toolLabel', 'Determine countries');
    fixture.componentRef.setInput('fileName', 'invoice.pdf');
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const originChips = el.querySelectorAll('[data-testid="doc-tool-chip-origin"]');
    expect(originChips.length).toBe(1);
    expect(originChips[0]!.textContent).toContain('Germany');
    expect(originChips[0]!.textContent).toContain('DE');

    const shippingChips = el.querySelectorAll('[data-testid="doc-tool-chip-shipping"]');
    expect(shippingChips.length).toBe(1);
    expect(shippingChips[0]!.textContent).toContain('Netherlands');
  });

  it('shows the low-confidence badge when bestConfidence < 0.6', () => {
    fixture.componentRef.setInput('result', makeResult({ bestConfidence: 0.4 }));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="doc-tool-low-confidence"]'),
    ).toBeTruthy();
  });

  it('hides the low-confidence badge when bestConfidence >= 0.6', () => {
    fixture.componentRef.setInput('result', makeResult({ bestConfidence: 0.9 }));
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('[data-testid="doc-tool-low-confidence"]'),
    ).toBeFalsy();
  });

  it('renders the evidence section collapsed by default and toggles on click', () => {
    fixture.componentRef.setInput('result', makeResult());
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('[data-testid="doc-tool-evidence-list"]'),
    ).toBeFalsy();
    const toggle = fixture.nativeElement.querySelector(
      '[data-testid="doc-tool-evidence-toggle"]',
    ) as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      fixture.nativeElement.querySelector('[data-testid="doc-tool-evidence-list"]'),
    ).toBeTruthy();
  });
});
