/**
 * Unit tests for `FileAttachPillComponent`.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FileAttachPillComponent } from './file-attach-pill.component';

describe('FileAttachPillComponent', () => {
  let fixture: ComponentFixture<FileAttachPillComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FileAttachPillComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(FileAttachPillComponent);
  });

  it('renders nothing when file is null', () => {
    fixture.componentRef.setInput('file', null);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="file-attach-pill"]')).toBeFalsy();
  });

  it('renders filename and a human-readable size', () => {
    const file = new File([new Uint8Array(2048)], 'invoice.pdf', {
      type: 'application/pdf',
    });
    fixture.componentRef.setInput('file', file);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.pill-name')?.textContent).toContain('invoice.pdf');
    expect(el.querySelector('.pill-size')?.textContent).toContain('2.0 kB');
    expect(el.querySelector('[data-testid="file-attach-privacy"]')?.textContent).toContain(
      'processed locally',
    );
  });

  it('emits remove when the ✕ button is clicked', () => {
    const file = new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' });
    fixture.componentRef.setInput('file', file);
    fixture.detectChanges();
    let removed = 0;
    fixture.componentInstance.remove.subscribe(() => (removed += 1));

    const btn = fixture.nativeElement.querySelector(
      '[data-testid="file-attach-remove"]',
    ) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    expect(removed).toBe(1);
  });

  it('exposes accessible labels on the remove button', () => {
    const file = new File([new Uint8Array(10)], 'a.pdf', { type: 'application/pdf' });
    fixture.componentRef.setInput('file', file);
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector(
      '[data-testid="file-attach-remove"]',
    ) as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Remove file');
  });
});
