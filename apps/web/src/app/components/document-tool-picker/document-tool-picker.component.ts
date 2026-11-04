/**
 * Bottom-sheet / centred dialog that asks the user which document
 * tool to apply to the just-attached file. Tools are loaded dynamically from
 * `GET /api/documents/tools` so adding a new tool BE-side surfaces here
 * without an FE deploy.
 *
 * A11y:
 *   - role="dialog" + aria-modal="true" + aria-labelledby
 *   - focus is moved to the first enabled tool button once the sheet has
 *     rendered (or onto Cancel until the tool list has arrived), and
 *     back to the trigger (the composer) once it closes
 *   - focus-trap with Tab / Shift+Tab cycling
 *   - Escape closes via the `cancel` output
 *   - clicking the backdrop emits `cancel` (a regular button so keyboard
 *     activation works without custom keydown wiring).
 *
 * `open` is a model: the picker closes itself on a pick or a cancel and
 * reports it through `openChange`, next to the `pick` / `cancel` outputs, so
 * a parent can bind `[(open)]` or keep its one-way binding plus handlers. A
 * one-way parent must clear its own flag on `pick` / `cancel` (as the chat
 * page does): re-sending an unchanged `true` does not reopen the picker.
 *
 * Tools whose `supportedMime` list does not include the attached file's MIME
 * are rendered disabled with an explanatory aria-label, so power-users see
 * which tools exist but understand why they cannot pick them.
 */

import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  model,
  output,
  untracked,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { DocumentTool } from '@polder-ai/shared-types';

import { currentFocus, focusableWithin, restoreFocus, trapTabKey } from '../dialog-focus.util';

@Component({
  selector: 'pl-document-tool-picker',
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  imports: [TranslocoPipe],
  template: `
    @if (open()) {
      <button
        type="button"
        class="backdrop"
        data-testid="tool-picker-backdrop"
        [attr.aria-label]="'chat.documentTools.close' | transloco"
        animate.enter="backdrop-enter"
        animate.leave="backdrop-leave"
        (click)="dismiss()"
      ></button>
      <div
        class="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pl-tool-picker-title"
        data-testid="tool-picker"
        animate.enter="sheet-enter"
        animate.leave="sheet-leave"
      >
        <header class="sheet-header">
          <h2 id="pl-tool-picker-title" class="sheet-title">
            {{ 'chat.documentTools.title' | transloco }}
          </h2>
          @if (file()) {
            <p class="sheet-sub" data-testid="tool-picker-filename">
              {{ file()!.name }}
            </p>
          }
        </header>

        @if (tools().length === 0) {
          <p class="empty" data-testid="tool-picker-empty">
            {{ 'chat.documentTools.empty' | transloco }}
          </p>
        } @else {
          <ul class="tool-list">
            @for (tool of tools(); track tool.id) {
              <li>
                <button
                  type="button"
                  class="tool-row"
                  [disabled]="!isCompatible(tool)"
                  [attr.data-testid]="'tool-row-' + tool.id"
                  [attr.aria-label]="
                    (isCompatible(tool)
                      ? 'chat.documentTools.ariaCompatible'
                      : 'chat.documentTools.ariaIncompatible'
                    ) | transloco: { label: tool.label, description: tool.description }
                  "
                  (click)="onPick(tool)"
                >
                  <span class="tool-label">{{ tool.label }}</span>
                  <span class="tool-desc">{{ tool.description }}</span>
                  <span class="tool-meta">
                    @if (!isCompatible(tool)) {
                      <span class="tool-incompat">{{
                        'chat.documentTools.incompatible' | transloco
                      }}</span>
                    } @else {
                      <span class="tool-eta">~{{ tool.estimatedSeconds }}s</span>
                    }
                  </span>
                </button>
              </li>
            }
          </ul>
        }

        <footer class="sheet-footer">
          <button
            type="button"
            class="btn btn-secondary"
            data-testid="tool-picker-cancel"
            (click)="dismiss()"
          >
            {{ 'common.actions.cancel' | transloco }}
          </button>
        </footer>
      </div>
    }
  `,
  styles: [
    `
      .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.4);
        border: 0;
        padding: 0;
        cursor: pointer;
        z-index: 999;
      }
      .sheet {
        position: fixed;
        z-index: 1000;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        width: min(560px, calc(100vw - 32px));
        max-height: 80vh;
        background: var(--pl-bg);
        color: var(--pl-fg);
        border: 1px solid var(--pl-border);
        border-radius: var(--pl-radius);
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.18);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      /* animate.enter / animate.leave: the backdrop fades, the sheet fades
         and scales from 96 %. Leaving parts ignore the pointer, so a double
         click cannot land on a closing sheet. */
      .backdrop-enter {
        animation: pl-picker-fade-in 160ms ease-out;
      }
      .backdrop-leave {
        animation: pl-picker-fade-out 120ms ease-in forwards;
        pointer-events: none;
      }
      .sheet-enter {
        animation: pl-picker-sheet-in 180ms cubic-bezier(0.2, 0, 0, 1);
      }
      .sheet-leave {
        animation: pl-picker-sheet-out 120ms ease-in forwards;
        pointer-events: none;
      }
      @keyframes pl-picker-fade-in {
        from {
          opacity: 0;
        }
      }
      @keyframes pl-picker-fade-out {
        to {
          opacity: 0;
        }
      }
      @keyframes pl-picker-sheet-in {
        from {
          opacity: 0;
          transform: translate(-50%, -50%) scale(0.96);
        }
      }
      @keyframes pl-picker-sheet-out {
        to {
          opacity: 0;
          transform: translate(-50%, -50%) scale(0.96);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .backdrop-enter,
        .backdrop-leave,
        .sheet-enter,
        .sheet-leave {
          animation: none;
        }
      }
      .sheet-header {
        padding: 18px 20px 8px;
        border-bottom: 1px solid var(--pl-border);
      }
      .sheet-title {
        margin: 0;
        font-size: 1.05rem;
        font-weight: 600;
      }
      .sheet-sub {
        margin: 6px 0 0;
        font-size: 0.85rem;
        color: var(--pl-fg-muted);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .empty {
        margin: 0;
        padding: 18px 20px;
        color: var(--pl-fg-muted);
        font-size: 0.9rem;
      }
      .tool-list {
        margin: 0;
        padding: 8px;
        list-style: none;
        overflow-y: auto;
      }
      .tool-row {
        width: 100%;
        text-align: left;
        background: transparent;
        border: 1px solid transparent;
        color: var(--pl-fg);
        padding: 12px 14px;
        border-radius: 8px;
        cursor: pointer;
        font: inherit;
        display: grid;
        grid-template-columns: 1fr auto;
        grid-template-rows: auto auto;
        column-gap: 12px;
        row-gap: 4px;
      }
      .tool-row:hover:not(:disabled),
      .tool-row:focus-visible:not(:disabled) {
        background: var(--pl-hover);
      }
      .tool-row:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .tool-label {
        font-weight: 600;
        font-size: 0.95rem;
        grid-column: 1;
        grid-row: 1;
      }
      .tool-desc {
        font-size: 0.83rem;
        color: var(--pl-fg-muted);
        grid-column: 1;
        grid-row: 2;
        line-height: 1.4;
      }
      .tool-meta {
        grid-column: 2;
        grid-row: 1 / span 2;
        align-self: start;
        font-size: 0.78rem;
        color: var(--pl-fg-muted);
      }
      .tool-incompat {
        color: var(--pl-fg-muted);
        font-style: italic;
      }
      .sheet-footer {
        padding: 12px 16px;
        border-top: 1px solid var(--pl-border);
        display: flex;
        justify-content: flex-end;
      }
      .btn {
        padding: 8px 14px;
        border-radius: 6px;
        font-size: 0.88rem;
        cursor: pointer;
        border: 1px solid var(--pl-border);
      }
      .btn-secondary {
        background: transparent;
        color: var(--pl-fg);
      }
      .btn-secondary:hover,
      .btn-secondary:focus-visible {
        background: var(--pl-hover);
      }
    `,
  ],
})
export class DocumentToolPickerComponent {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly open = model<boolean>(false);
  readonly tools = input.required<DocumentTool[]>();
  readonly file = input<File | null>(null);

  readonly pick = output<string>();
  readonly cancel = output<void>();

  /** Element to return focus to once the picker closes. */
  private previousFocus: HTMLElement | null = null;
  /**
   * What the picker focused on open for want of a usable tool (Cancel),
   * until a usable tool arrives or the picker closes; null otherwise.
   */
  private fallbackFocus: HTMLElement | null = null;

  /** Currently attached MIME type — empty when no file is set. */
  readonly fileMime = computed<string>(() => this.file()?.type ?? '');

  constructor() {
    // Focus follows the open state, after the render that added (or started
    // removing) the sheet: in on open, back to the trigger on close.
    afterRenderEffect(() => {
      const isOpen = this.open();
      untracked(() => (isOpen ? this.focusInto() : this.focusBack()));
    });
    // The chat page loads the tools when a file is attached, so a quick
    // submit can open the picker before they arrive: focus then starts on
    // Cancel and moves to the first usable tool once the list renders.
    afterRenderEffect(() => {
      this.tools();
      untracked(() => this.focusArrivedTool());
    });
  }

  isCompatible(tool: DocumentTool): boolean {
    const mime = this.fileMime();
    if (!mime) {
      // No file attached — allow all tools (the picker shouldn't open without
      // a file, but keep this safe in tests/edge cases).
      return true;
    }
    return tool.supportedMime.includes(mime);
  }

  onPick(tool: DocumentTool): void {
    if (!this.open() || !this.isCompatible(tool)) {
      return;
    }
    this.open.set(false);
    this.pick.emit(tool.id);
  }

  /** Closes without a choice (backdrop, Cancel, Escape). */
  dismiss(): void {
    if (!this.open()) {
      return;
    }
    this.open.set(false);
    this.cancel.emit();
  }

  /** Document-level keydown (host listener): Escape cancels, Tab stays in the sheet. */
  onDocumentKeydown(event: KeyboardEvent): void {
    if (!this.open()) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dismiss();
      return;
    }
    const sheet = this.sheet();
    if (sheet) {
      trapTabKey(event, sheet);
    }
  }

  /** Remembers the trigger, then focuses the first usable tool (else Cancel). */
  private focusInto(): void {
    const sheet = this.sheet();
    if (!sheet) {
      return;
    }
    this.previousFocus = currentFocus(sheet.ownerDocument);
    const focusables = focusableWithin(sheet);
    const tool = firstUsableTool(focusables);
    const target = tool ?? focusables[0] ?? null;
    target?.focus();
    this.fallbackFocus = tool ? null : target;
  }

  /**
   * Once a usable tool has arrived in a picker that opened without one,
   * focuses it — but only while focus still rests on the fallback: a user
   * who already moved it keeps it. Happens at most once per opening.
   */
  private focusArrivedTool(): void {
    const sheet = this.sheet();
    const fallback = this.fallbackFocus;
    if (!sheet || !fallback) {
      return;
    }
    const tool = firstUsableTool(focusableWithin(sheet));
    if (!tool) {
      return;
    }
    this.fallbackFocus = null;
    if (sheet.ownerDocument.activeElement === fallback) {
      tool.focus();
    }
  }

  private focusBack(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    this.fallbackFocus = null;
    restoreFocus(target, this.host.nativeElement);
  }

  /** The open sheet; a sheet still fading out after a close does not count. */
  private sheet(): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>('.sheet:not(.sheet-leave)');
  }
}

/** The first enabled tool row among a sheet's focusable controls. */
function firstUsableTool(focusables: HTMLElement[]): HTMLElement | undefined {
  return focusables.find((el) => el.classList.contains('tool-row'));
}
