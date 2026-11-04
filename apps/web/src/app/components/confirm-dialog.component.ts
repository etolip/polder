/**
 * pl-confirm-dialog — generic modal confirmation for destructive/consequential
 * actions (archive a group, send a real digest). Mirrors the focus-trap/Esc
 * idiom of the other modal dialogs. Backdrop click + Esc = cancel.
 *
 * Focus: once the dialog has rendered, focus moves to the cancel button (the
 * safe choice for a consequential action) and Tab stays inside the dialog;
 * on close it returns to the control that opened it. The message is the
 * dialog's description, so screen readers read it along with the title.
 *
 * `open` is a model: either choice closes the dialog and reports it through
 * `openChange`, next to the `confirm` / `cancel` outputs, so a parent can
 * bind `[(open)]` or keep its one-way binding plus handlers. A one-way parent
 * must clear its own flag on `confirm` / `cancel` (as the digest pages do):
 * re-sending an unchanged `true` does not reopen the dialog.
 */

import {
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  model,
  output,
  untracked,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { currentFocus, restoreFocus, trapTabKey } from './dialog-focus.util';

/** Per-instance ids for aria-describedby (a page can hold several dialogs). */
let nextId = 0;

@Component({
  selector: 'pl-confirm-dialog',
  host: {
    '(document:keydown)': 'onDocumentKeydown($event)',
    // `title` is an input, but a static title="…" on the host also stays a
    // native attribute: its tooltip would show over the whole backdrop.
    '[attr.title]': 'null',
  },
  imports: [TranslocoPipe],
  template: `
    @if (open()) {
      <div
        class="backdrop"
        animate.enter="backdrop-enter"
        animate.leave="backdrop-leave"
        (click)="onCancel()"
      >
        <div
          class="dialog"
          role="dialog"
          aria-modal="true"
          [attr.aria-label]="title() ?? ('common.actions.confirm' | transloco)"
          [attr.aria-describedby]="messageId"
          animate.enter="dialog-enter"
          animate.leave="dialog-leave"
          (click)="$event.stopPropagation()"
        >
          <h2 class="title">{{ title() ?? ('common.actions.confirm' | transloco) }}</h2>
          <p class="message" [id]="messageId">{{ message() }}</p>
          <div class="actions">
            <button type="button" class="btn btn-cancel" (click)="onCancel()">
              {{ cancelLabel() ?? ('common.actions.cancel' | transloco) }}
            </button>
            <button
              type="button"
              class="btn btn-confirm"
              [class.btn-danger]="danger()"
              (click)="onConfirm()"
            >
              {{ confirmLabel() ?? ('common.actions.confirm' | transloco) }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [
    `
      .backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1000;
      }
      .dialog {
        background: var(--pl-bg, #fff);
        border: 1px solid var(--pl-border);
        border-radius: 10px;
        padding: 22px 24px;
        max-width: 420px;
        width: calc(100% - 32px);
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
      }
      /* animate.enter / animate.leave: the backdrop fades, the dialog rises
         and scales in. Leaving parts ignore the pointer, so a double click
         cannot confirm twice. */
      .backdrop-enter {
        animation: pl-confirm-fade-in 160ms ease-out;
      }
      .backdrop-leave {
        animation: pl-confirm-fade-out 120ms ease-in forwards;
        pointer-events: none;
      }
      .dialog-enter {
        animation: pl-confirm-dialog-in 180ms cubic-bezier(0.2, 0, 0, 1);
      }
      .dialog-leave {
        animation: pl-confirm-dialog-out 120ms ease-in forwards;
        pointer-events: none;
      }
      @keyframes pl-confirm-fade-in {
        from {
          opacity: 0;
        }
      }
      @keyframes pl-confirm-fade-out {
        to {
          opacity: 0;
        }
      }
      @keyframes pl-confirm-dialog-in {
        from {
          opacity: 0;
          transform: translateY(8px) scale(0.97);
        }
      }
      @keyframes pl-confirm-dialog-out {
        to {
          opacity: 0;
          transform: scale(0.97);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .backdrop-enter,
        .backdrop-leave,
        .dialog-enter,
        .dialog-leave {
          animation: none;
        }
      }
      .title {
        margin: 0 0 8px;
        font-size: 1rem;
        color: var(--pl-fg);
      }
      .message {
        margin: 0 0 18px;
        font-size: 0.88rem;
        color: var(--pl-fg-muted);
        line-height: 1.5;
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        gap: 10px;
      }
      .btn {
        background: transparent;
        border: 1px solid var(--pl-border);
        color: var(--pl-fg);
        padding: 6px 14px;
        border-radius: 6px;
        cursor: pointer;
        font-size: 0.82rem;
      }
      .btn:hover {
        background: var(--pl-hover);
      }
      .btn-confirm {
        background: var(--pl-bg-muted);
      }
      .btn-danger {
        border-color: var(--pl-danger, #c0392b);
        color: var(--pl-danger, #c0392b);
      }
      .btn-danger:hover {
        background: var(--pl-danger, #c0392b);
        color: var(--pl-on-danger, #fff);
      }
    `,
  ],
})
export class ConfirmDialogComponent {
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly open = model(false);
  /** Without a title, label or cancel label the generic translated texts apply. */
  readonly title = input<string | null>(null);
  readonly message = input('');
  readonly confirmLabel = input<string | null>(null);
  readonly cancelLabel = input<string | null>(null);
  readonly danger = input(false);

  readonly confirm = output<void>();
  readonly cancel = output<void>();

  protected readonly messageId = `pl-confirm-dialog-message-${nextId++}`;
  /** Element to return focus to once the dialog closes. */
  private previousFocus: HTMLElement | null = null;

  constructor() {
    // Focus follows the open state, after the render that added (or started
    // removing) the dialog.
    afterRenderEffect(() => {
      const isOpen = this.open();
      untracked(() => (isOpen ? this.focusInto() : this.focusBack()));
    });
  }

  /** Cancel button, backdrop click or Escape. */
  onCancel(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.cancel.emit();
  }

  onConfirm(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.confirm.emit();
  }

  /** Document-level keydown (host listener): Escape cancels, Tab stays in the dialog. */
  onDocumentKeydown(event: KeyboardEvent): void {
    if (!this.open()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.onCancel();
      return;
    }
    const dialog = this.dialog();
    if (dialog) trapTabKey(event, dialog);
  }

  private focusInto(): void {
    const dialog = this.dialog();
    if (!dialog) return;
    this.previousFocus = currentFocus(dialog.ownerDocument);
    dialog.querySelector<HTMLElement>('.btn-cancel')?.focus();
  }

  private focusBack(): void {
    const target = this.previousFocus;
    this.previousFocus = null;
    restoreFocus(target, this.host.nativeElement);
  }

  /** The open dialog; one still fading out after a close does not count. */
  private dialog(): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>('.dialog:not(.dialog-leave)');
  }
}
