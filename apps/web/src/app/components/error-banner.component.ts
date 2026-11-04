/**
 * Top-of-app sticky banner used for transport-level failures
 * (network down, /healthz unreachable). Subtle accent — never red — because
 * the app may still be partially usable from the user's perspective. Auto-
 * retry copy is informational; the underlying poll is owned by
 * {@link ConnectivityService}.
 *
 * The banner is purely presentational — it reads `online` from the injected
 * service and renders a single line + manual probe-button. Hidden when the
 * app is online, so it does not eat layout space in the happy path. The copy
 * is short and the phone layout compact, so it stays within two lines at
 * 360 px (it took three to four before).
 */

import { Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { ConnectivityService } from '../services/connectivity.service';

@Component({
  selector: 'pl-error-banner',
  imports: [TranslocoPipe],
  template: `
    @if (connectivity.showOfflineBanner()) {
      <div class="banner" role="status" aria-live="polite" data-testid="error-banner-offline">
        <span class="dot" aria-hidden="true"></span>
        <span class="text">{{ 'shell.offline.text' | transloco }}</span>
        <!-- The name starts with the visible text, so "Retry now" also
             works for voice control (WCAG 2.5.3); keep that in every
             language. -->
        <button
          type="button"
          class="probe-btn"
          (click)="probeNow()"
          [attr.aria-label]="'shell.offline.retryLabel' | transloco"
        >
          {{ 'shell.offline.retry' | transloco }}
        </button>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: block;
        position: sticky;
        top: 0;
        z-index: 50;
      }
      .banner {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 20px;
        background: var(--pl-bg-muted);
        color: var(--pl-fg);
        border-bottom: 1px solid var(--pl-accent-special-border);
        box-shadow: 0 1px 0 var(--pl-border);
        font-size: 0.85rem;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--pl-accent-special);
        flex: 0 0 auto;
      }
      .text {
        flex: 1;
        color: var(--pl-fg-muted);
        line-height: 1.35;
      }
      .probe-btn {
        flex: 0 0 auto;
        white-space: nowrap;
        background: transparent;
        border: 1px solid var(--pl-border);
        color: var(--pl-fg);
        border-radius: 6px;
        padding: 4px 10px;
        cursor: pointer;
        font: inherit;
        font-size: 0.8rem;
      }
      .probe-btn:hover,
      .probe-btn:focus-visible {
        background: var(--pl-hover);
      }
      /* Phones: the header's compact spacing, so the copy keeps a line's
         worth of width next to the button (two lines at 320-360 px). */
      @media (max-width: 800px) {
        .banner {
          gap: 8px;
          padding: 8px 12px;
        }
        .probe-btn {
          padding: 4px 8px;
        }
      }
    `,
  ],
})
export class ErrorBannerComponent {
  readonly connectivity = inject(ConnectivityService);

  probeNow(): void {
    void this.connectivity.probeOnce();
  }
}
