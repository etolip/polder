/**
 * Unit test for `ChatInputComponent`'s attach controls.
 *
 * The hidden file input is driven by the visible paperclip button, so it
 * must not be a second (invisible) tab stop, yet keep its accessible name
 * for assistive tech that reaches it directly.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ChatInputComponent } from './chat-input.component';

describe('ChatInputComponent attach controls', () => {
  let fixture: ComponentFixture<ChatInputComponent>;

  function build(): HTMLElement {
    TestBed.configureTestingModule({ imports: [ChatInputComponent] });
    fixture = TestBed.createComponent(ChatInputComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('keeps the hidden file input out of the tab order but labelled', () => {
    const root = build();
    const fileInput = root.querySelector('[data-testid="composer-file-input"]') as HTMLInputElement;
    expect(fileInput.tabIndex).toBe(-1);
    expect(fileInput.getAttribute('aria-label')).toBe('Choose PDF file');
  });

  it('opens the file picker from the visible attach button', () => {
    const root = build();
    const fileInput = root.querySelector('[data-testid="composer-file-input"]') as HTMLInputElement;
    let opened = 0;
    // Replace the native picker so the test never opens a dialog.
    fileInput.click = () => {
      opened++;
    };
    (root.querySelector('[data-testid="composer-attach"]') as HTMLButtonElement).click();
    expect(opened).toBe(1);
  });
});
