/**
 * Header-level light/dark theme toggle button.
 *
 * Up to 800 px it collapses to a 40 px icon-only button; the aria-label and
 * the title tooltip keep it named and explained without the text label.
 */

import { Component, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { ThemeService } from '../services/theme.service';

@Component({
  selector: 'pl-theme-toggle',
  imports: [TranslocoPipe],
  template: `
    <button
      type="button"
      class="theme-toggle"
      data-testid="theme-toggle"
      [attr.aria-label]="actionKey() | transloco"
      [attr.title]="actionKey() | transloco"
      (click)="theme.toggle()"
    >
      @if (theme.theme() === 'dark') {
        <svg
          class="theme-icon"
          data-testid="theme-icon-sun"
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="M4.93 4.93l1.41 1.41" />
          <path d="M17.66 17.66l1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="M4.93 19.07l1.41-1.41" />
          <path d="M17.66 6.34l1.41-1.41" />
        </svg>
        <span class="theme-label">{{ 'shell.theme.light' | transloco }}</span>
      } @else {
        <svg
          class="theme-icon"
          data-testid="theme-icon-moon"
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
        </svg>
        <span class="theme-label">{{ 'shell.theme.dark' | transloco }}</span>
      }
    </button>
  `,
  styles: [
    `
      .theme-toggle {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: transparent;
        border: 1px solid var(--pl-border);
        color: var(--pl-fg);
        padding: 6px 14px;
        border-radius: 6px;
        cursor: pointer;
        font-size: 0.85rem;
      }
      .theme-toggle:hover {
        background: var(--pl-hover);
      }
      .theme-icon {
        flex-shrink: 0;
      }
      /* Compact header: icon-only ghost button with a 40 px touch target. */
      @media (max-width: 800px) {
        .theme-toggle {
          justify-content: center;
          width: 40px;
          height: 40px;
          padding: 0;
          border-color: transparent;
          color: var(--pl-fg-muted);
        }
        .theme-toggle:hover {
          color: var(--pl-fg);
        }
        .theme-icon {
          width: 18px;
          height: 18px;
        }
        .theme-label {
          display: none;
        }
      }
    `,
  ],
})
export class ThemeToggleComponent {
  readonly theme = inject(ThemeService);

  /** What a click does (translation key); names the button and doubles as its tooltip. */
  readonly actionKey = computed<string>(() =>
    this.theme.theme() === 'dark' ? 'shell.theme.toLight' : 'shell.theme.toDark',
  );
}
