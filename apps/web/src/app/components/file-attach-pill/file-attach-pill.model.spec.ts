/**
 * `FileAttachPillComponent`'s `file` model: removing clears the pill itself
 * and reports `fileChange(null)` next to the existing `remove` output.
 *
 * Portable on purpose (plain describe/it/expect, no runner-specific spies or
 * clocks), so it runs unchanged under Karma/Jasmine and Vitest.
 */

import { TestBed } from '@angular/core/testing';

import { FileAttachPillComponent } from './file-attach-pill.component';

describe('FileAttachPillComponent file model', () => {
  it('clears itself on remove and reports fileChange(null) plus remove', async () => {
    TestBed.configureTestingModule({ imports: [FileAttachPillComponent] });
    const fixture = TestBed.createComponent(FileAttachPillComponent);
    fixture.componentRef.setInput(
      'file',
      new File([new Uint8Array(10)], 'quote.pdf', { type: 'application/pdf' }),
    );
    const changes: (File | null)[] = [];
    let removed = 0;
    fixture.componentInstance.file.subscribe((f) => changes.push(f));
    fixture.componentInstance.remove.subscribe(() => removed++);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('[data-testid="file-attach-remove"]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(changes).toEqual([null]);
    expect(removed).toBe(1);
    expect(fixture.componentInstance.file()).toBeNull();
    expect(root.querySelector('[data-testid="file-attach-pill"]')).toBeNull();
  });
});
