/**
 * Chat composer: autosizing textarea + submit button.
 *
 * Behaviour:
 *   Enter            -> submit (if not disabled and content is non-empty)
 *   Shift+Enter      -> insert newline (default textarea behaviour)
 *   disabled=true    -> input + button non-interactive (request in flight)
 *
 * Adds a paperclip button + hidden file-input + drag/drop drop-
 * zone over the entire composer. Selecting (or dropping) a PDF emits an
 * `attach` event with the `File`. The parent owns the attached-file state
 * (it also renders the file-pill above the composer and runs the tool-
 * picker on submit). With `attachEnabled` false (the user's role grants no
 * document analysis) the attach button, the file input and the drop-zone
 * are gone.
 *
 * Autosize grows the textarea between MIN_ROWS and MAX_ROWS (8) by toggling
 * `height: auto` then snapping to `scrollHeight`, after every render that
 * changed the text. No external libs.
 */

import {
  Component,
  ElementRef,
  afterRenderEffect,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/** Prompt lifted into the composer by the parent (onboarding chips). */
export interface ComposerPreset {
  tick: number;
  value: string;
}

const MAX_ROWS = 8;
const LINE_HEIGHT_PX = 22;
const VERTICAL_PADDING_PX = 20; // 10px top + 10px bottom
const MAX_HEIGHT_PX = MAX_ROWS * LINE_HEIGHT_PX + VERTICAL_PADDING_PX;

@Component({
  selector: 'pl-chat-input',
  imports: [TranslocoPipe],
  template: `
    <form
      class="composer"
      [class.composer-dragover]="dragOver()"
      (submit)="onSubmit($event)"
      (dragenter)="onDragEnter($event)"
      (dragover)="onDragOver($event)"
      (dragleave)="onDragLeave($event)"
      (drop)="onDrop($event)"
    >
      <label for="pl-chat-input-textarea" class="visually-hidden">
        {{ 'chat.input.label' | transloco }}
      </label>

      @if (attachEnabled()) {
        <button
          type="button"
          class="composer-attach"
          data-testid="composer-attach"
          [attr.aria-label]="'chat.input.attach' | transloco"
          [attr.title]="'chat.input.attachTitle' | transloco"
          [disabled]="disabled()"
          (click)="onAttachClick()"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            width="18"
            height="18"
            aria-hidden="true"
          >
            <path
              d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
            />
          </svg>
        </button>
        <!-- Opened by the attach button, so it stays out of the tab order. -->
        <input
          #fileInput
          type="file"
          class="visually-hidden"
          tabindex="-1"
          data-testid="composer-file-input"
          [attr.aria-label]="'chat.input.fileInput' | transloco"
          accept="application/pdf"
          (change)="onFileChange($event)"
        />
      }

      <textarea
        #textarea
        id="pl-chat-input-textarea"
        class="composer-textarea"
        [value]="value()"
        [disabled]="disabled()"
        [attr.aria-label]="'chat.input.label' | transloco"
        [attr.aria-disabled]="disabled() ? 'true' : 'false'"
        rows="1"
        [attr.placeholder]="'chat.input.placeholder' | transloco"
        (input)="onInput($event)"
        (keydown)="onKeydown($event)"
      ></textarea>
      <button
        type="submit"
        class="composer-submit"
        [disabled]="disabled() || !canSubmit()"
        [attr.aria-label]="'chat.input.sendLabel' | transloco"
      >
        {{ 'chat.input.send' | transloco }}
      </button>

      @if (dragOver()) {
        <div class="drop-overlay" aria-hidden="true">
          {{ 'chat.input.dropOverlay' | transloco }}
        </div>
      }
    </form>
  `,
  styles: [
    `
      .composer {
        position: relative;
        display: flex;
        gap: 10px;
        align-items: flex-end;
        padding: 12px 16px;
        border: 1px solid var(--pl-border);
        border-radius: 12px;
        background: var(--pl-bg-muted);
      }
      .composer-dragover {
        border-style: dashed;
        border-color: var(--pl-accent);
      }
      /* Focus in the text field puts the shared focus ring (global.css)
         around the whole composer box: the borderless field has no edge of
         its own to draw it on, so it drops its own outline below. */
      .composer:has(.composer-textarea:focus-visible) {
        outline: 2px solid var(--pl-focus-ring);
        outline-offset: 2px;
      }
      /* A textarea's intrinsic width (from its default cols) would set the
         composer's minimum width and push it past a 320-360 px viewport.
         The percentage width drops that minimum to zero without changing
         the preferred width, and min-width lets the flex item shrink. */
      .composer-textarea {
        flex: 1;
        width: 100%;
        min-width: 0;
        resize: none;
        border: none;
        outline: none;
        background: transparent;
        color: var(--pl-fg);
        font-family: var(--pl-font-body);
        font-size: 0.95rem;
        line-height: 1.5;
        padding: 6px 4px;
        max-height: ${MAX_HEIGHT_PX}px;
        overflow-y: auto;
      }
      .composer-textarea::placeholder {
        color: var(--pl-fg-muted);
      }
      .composer-textarea:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }
      .composer-attach {
        background: transparent;
        border: 1px solid transparent;
        color: var(--pl-fg-muted);
        cursor: pointer;
        padding: 6px;
        border-radius: 8px;
        min-width: 36px;
        min-height: 36px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
      }
      .composer-attach:hover:not(:disabled),
      .composer-attach:focus-visible:not(:disabled) {
        background: var(--pl-hover);
        color: var(--pl-fg);
      }
      .composer-attach:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .composer-submit {
        background: var(--pl-accent);
        color: var(--pl-on-accent);
        border: none;
        border-radius: 8px;
        padding: 8px 16px;
        cursor: pointer;
        font-size: 0.9rem;
        font-weight: 500;
      }
      .composer-submit:hover:not(:disabled) {
        filter: brightness(1.05);
      }
      .composer-submit:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      /* Narrow phones: trim the padding so the textarea keeps room for its
         placeholder next to the attach and send buttons. */
      @media (max-width: 400px) {
        .composer {
          gap: 6px;
          padding: 8px 10px;
        }
        .composer-submit {
          padding: 8px 12px;
        }
      }
      .drop-overlay {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: rgba(0, 0, 0, 0.06);
        color: var(--pl-fg);
        font-size: 0.92rem;
        font-weight: 500;
        border-radius: 12px;
        pointer-events: none;
      }
      .visually-hidden {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }
    `,
  ],
})
export class ChatInputComponent {
  readonly disabled = input<boolean>(false);
  /** False hides the attach button and ignores dropped files (no document analysis). */
  readonly attachEnabled = input<boolean>(true);
  /**
   * Onboarding chip lifts a prompt into the textarea by writing
   * to this input. The parent sends a new object per pick (with a bumped
   * `tick`), so picking the same prompt twice still resets the composer;
   * tick 0 is the parent's initial "no preset yet" state.
   */
  readonly preset = input<ComposerPreset | null>(null);
  readonly submitQuestion = output<string>();
  /** Fires when the user picks (or drops) a file in the composer. */
  readonly attach = output<File>();

  /**
   * Composer text: typing writes it locally, and every new `preset` resets
   * it to the preset's prompt.
   */
  readonly value = linkedSignal<ComposerPreset | null, string>({
    source: this.preset,
    computation: (preset, previous) =>
      preset && preset.tick !== 0 ? preset.value : (previous?.value ?? ''),
  });
  readonly dragOver = signal<boolean>(false);
  readonly textarea = viewChild<ElementRef<HTMLTextAreaElement>>('textarea');
  readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  constructor() {
    // Autosize once the new text is in the DOM: after typing, a preset, or
    // the reset after a submit.
    afterRenderEffect(() => {
      this.value();
      untracked(() => this.autosize());
    });
    // A chip pick focuses the composer with the caret after the
    // inserted prompt. Runs after the render that wrote the preset's value
    // into the textarea, so the caret lands at its real end.
    afterRenderEffect(() => {
      const preset = this.preset();
      if (!preset || preset.tick === 0) {
        return;
      }
      const ta = untracked(this.textarea)?.nativeElement;
      if (!ta) {
        return;
      }
      ta.focus();
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    });
  }

  canSubmit(): boolean {
    return this.value().trim().length > 0;
  }

  onInput(event: Event): void {
    const ta = event.target as HTMLTextAreaElement;
    this.value.set(ta.value);
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') {
      return;
    }
    if (event.shiftKey) {
      // Allow newline.
      return;
    }
    event.preventDefault();
    this.trySubmit();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    this.trySubmit();
  }

  // ---------------------------------------------------- Attach pad

  onAttachClick(): void {
    if (this.disabled()) {
      return;
    }
    const input = this.fileInput()?.nativeElement;
    if (!input) {
      return;
    }
    // Reset so picking the same file again still fires `change`.
    input.value = '';
    input.click();
  }

  onFileChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.attach.emit(file);
    }
  }

  onDragEnter(event: DragEvent): void {
    if (this.disabled() || !this.attachEnabled()) {
      return;
    }
    if (!this.hasFiles(event)) {
      return;
    }
    event.preventDefault();
    this.dragOver.set(true);
  }

  onDragOver(event: DragEvent): void {
    if (this.disabled() || !this.attachEnabled()) {
      return;
    }
    if (!this.hasFiles(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    if (!this.dragOver()) {
      this.dragOver.set(true);
    }
  }

  onDragLeave(event: DragEvent): void {
    // Only clear when leaving the composer element itself (not just hopping
    // between child nodes). `relatedTarget` is null when leaving the window.
    const related = event.relatedTarget as Node | null;
    const composer = event.currentTarget as HTMLElement;
    if (related && composer.contains(related)) {
      return;
    }
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    if (this.disabled() || !this.attachEnabled()) {
      this.dragOver.set(false);
      return;
    }
    event.preventDefault();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.attach.emit(file);
    }
  }

  private hasFiles(event: DragEvent): boolean {
    const types = event.dataTransfer?.types;
    if (!types) {
      return false;
    }
    // `DataTransferItemList` exposes a `contains`-shaped polyfill via Array;
    // older browsers expose only `length`. Cover both.
    if (typeof (types as unknown as string[]).includes === 'function') {
      return (types as unknown as string[]).includes('Files');
    }
    for (let i = 0; i < types.length; i++) {
      if (types[i] === 'Files') {
        return true;
      }
    }
    return false;
  }

  private trySubmit(): void {
    if (this.disabled() || !this.canSubmit()) {
      return;
    }
    const text = this.value().trim();
    this.submitQuestion.emit(text);
    this.value.set('');
  }

  private autosize(): void {
    const ta = this.textarea()?.nativeElement;
    if (!ta) {
      return;
    }
    ta.style.height = 'auto';
    const next = Math.min(ta.scrollHeight, MAX_HEIGHT_PX);
    ta.style.height = `${next}px`;
  }
}
