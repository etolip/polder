/**
 * Loading state: a spinner and a label, shown while a thread's history
 * loads (the streaming answer has its own thinking indicator).
 */

import { Component } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

@Component({
  selector: 'pl-loading-indicator',
  imports: [TranslocoPipe],
  template: `
    <div class="loading" role="status" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <span class="label">{{ 'chat.loading.label' | transloco }}</span>
    </div>
  `,
  styles: [
    `
      .loading {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        padding: 12px 16px;
        color: var(--pl-fg-muted);
        font-size: 0.92rem;
      }
      .spinner {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        border: 2px solid var(--pl-border);
        border-top-color: var(--pl-accent);
        animation: pl-spin 700ms linear infinite;
      }
      @keyframes pl-spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation-duration: 2s;
        }
      }
    `,
  ],
})
export class LoadingIndicatorComponent {}
