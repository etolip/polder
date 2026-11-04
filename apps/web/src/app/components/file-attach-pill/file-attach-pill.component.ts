/**
 * Inline file attachment pill rendered above the chat composer.
 *
 * Shows the chosen filename + size + a remove (✕) control. A privacy line is
 * permanently visible underneath while the pill is open so users see — every
 * time — that the document is processed locally and discarded after extract.
 *
 * The pill is presentational: parent owns the `File` object and re-renders
 * the pill via the `file` input. Removing fires `(remove)` so the parent can
 * clear its own state. `file` is a model, so the pill also clears itself and
 * reports `fileChange(null)`: a parent can bind `[(file)]` instead.
 */

import { Component, computed, model, output } from '@angular/core';

import { TranslocoPipe } from '@jsverse/transloco';

import { formatFileSize } from '../../models/document-tool.model';

@Component({
  selector: 'pl-file-attach-pill',
  imports: [TranslocoPipe],
  template: `
    @if (file(); as f) {
      <div class="pill-wrap" data-testid="file-attach-pill">
        <div class="pill" role="group" [attr.aria-label]="'chat.filePill.group' | transloco">
          <span class="pill-icon" aria-hidden="true">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              width="16"
              height="16"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </span>
          <span class="pill-name" [attr.title]="f.name">{{ f.name }}</span>
          <span class="pill-size">{{ sizeLabel() }}</span>
          <button
            type="button"
            class="pill-remove"
            data-testid="file-attach-remove"
            [attr.aria-label]="'chat.filePill.remove' | transloco"
            (click)="removeFile()"
          >
            ✕
          </button>
        </div>
        <p class="privacy" data-testid="file-attach-privacy">
          {{ 'chat.filePill.privacy' | transloco }}
        </p>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
      }
      .pill-wrap {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 8px 6px 10px;
        max-width: 100%;
        border: 1px solid var(--pl-border);
        background: var(--pl-bg-muted);
        color: var(--pl-fg);
        border-radius: 999px;
        font-size: 0.85rem;
        align-self: flex-start;
      }
      .pill-icon {
        display: inline-flex;
        align-items: center;
        color: var(--pl-accent);
        flex: 0 0 auto;
      }
      .pill-name {
        max-width: 360px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 500;
      }
      .pill-size {
        color: var(--pl-fg-muted);
        font-variant-numeric: tabular-nums;
        font-size: 0.78rem;
      }
      .pill-remove {
        background: transparent;
        border: none;
        color: var(--pl-fg-muted);
        cursor: pointer;
        font-size: 0.95rem;
        line-height: 1;
        padding: 2px 6px;
        border-radius: 999px;
        min-width: 24px;
        min-height: 24px;
      }
      .pill-remove:hover,
      .pill-remove:focus-visible {
        background: var(--pl-hover);
        color: var(--pl-fg);
      }
      .privacy {
        margin: 0;
        font-size: 0.74rem;
        color: var(--pl-fg-muted);
        line-height: 1.3;
      }
    `,
  ],
})
export class FileAttachPillComponent {
  readonly file = model<File | null>(null);
  readonly remove = output<void>();

  readonly sizeLabel = computed<string>(() => {
    const f = this.file();
    return f ? formatFileSize(f.size) : '';
  });

  removeFile(): void {
    this.file.set(null);
    this.remove.emit();
  }
}
