/**
 * Renderer for assistant messages with
 * `kind === 'document-tool-result'`. v1 only handles the `pdf-origin` tool
 * payload but the component is keyed on `result.toolId` so future tools
 * (allergens, HS-codes, summaries) can hang their own renderer off the same
 * union without touching the chat plumbing.
 *
 * Visual:
 *   - Header line: tool label + filename (when present).
 *   - "Country of origin" + "Country of shipment" sections, each rendered
 *     as a list of country chips (flag emoji + country name in the UI
 *     language + ISO2 code).
 *   - Confidence badge when `bestConfidence < 0.6` so users notice that the
 *     extractor's signal was weak (e.g. postcode-only fallback).
 *   - Collapsible "Evidence" section, default-collapsed; expanding reveals one
 *     row per evidence entry (page + confidence + snippet in code style).
 */

import { Component, computed, inject, input, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import type { DocumentToolResult, PdfOriginResult } from '@polder-ai/shared-types';

import { LanguageService } from '../../i18n/language.service';
import { iso2ToFlag, iso2ToLabel } from '../../models/document-tool.model';

const LOW_CONFIDENCE_THRESHOLD = 0.6;

@Component({
  selector: 'pl-document-tool-result',
  imports: [TranslocoPipe],
  template: `
    <article class="card" data-testid="doc-tool-result">
      <header class="card-header">
        <span class="card-title">{{
          toolLabel() ?? ('chat.documentResult.title' | transloco)
        }}</span>
        @if (fileName()) {
          <span class="card-file" [attr.title]="fileName()">{{ fileName() }}</span>
        }
        @if (lowConfidence()) {
          <span
            class="badge badge-low"
            data-testid="doc-tool-low-confidence"
            [attr.aria-label]="'chat.documentResult.lowConfidence' | transloco"
          >
            {{ 'chat.documentResult.lowConfidence' | transloco }}
          </span>
        }
      </header>

      @if (isOrigin()) {
        @if (originPayload(); as p) {
          <section class="section" data-testid="doc-tool-origin">
            <h3 class="section-title">{{ 'chat.documentResult.origin' | transloco }}</h3>
            @if (p.originCountries.length === 0) {
              <p class="empty">{{ 'chat.documentResult.notFound' | transloco }}</p>
            } @else {
              <ul class="chips">
                @for (code of p.originCountries; track code) {
                  <li
                    class="chip"
                    [attr.aria-label]="chipAriaLabel(code)"
                    data-testid="doc-tool-chip-origin"
                  >
                    <span class="chip-flag" aria-hidden="true">{{ flagOf(code) }}</span>
                    <span class="chip-name">{{ labelOf(code) }}</span>
                    <span class="chip-iso">{{ code }}</span>
                  </li>
                }
              </ul>
            }
          </section>

          <section class="section">
            <h3 class="section-title">{{ 'chat.documentResult.shipping' | transloco }}</h3>
            @if (p.dispatchCountries.length === 0) {
              <p class="empty">{{ 'chat.documentResult.notFound' | transloco }}</p>
            } @else {
              <ul class="chips">
                @for (code of p.dispatchCountries; track code) {
                  <li
                    class="chip"
                    [attr.aria-label]="chipAriaLabel(code)"
                    data-testid="doc-tool-chip-shipping"
                  >
                    <span class="chip-flag" aria-hidden="true">{{ flagOf(code) }}</span>
                    <span class="chip-name">{{ labelOf(code) }}</span>
                    <span class="chip-iso">{{ code }}</span>
                  </li>
                }
              </ul>
            }
          </section>
        }
      } @else {
        <p class="empty">
          {{ 'chat.documentResult.unknown' | transloco: { toolId: result().toolId } }}
        </p>
      }

      <section class="evidence">
        <button
          type="button"
          class="evidence-toggle"
          data-testid="doc-tool-evidence-toggle"
          [attr.aria-expanded]="evidenceOpen()"
          (click)="toggleEvidence()"
        >
          <span class="caret" [class.caret-open]="evidenceOpen()" aria-hidden="true">▸</span>
          {{ 'chat.documentResult.evidence' | transloco: { count: result().evidence.length } }}
        </button>
        @if (evidenceOpen()) {
          <ul class="evidence-list" data-testid="doc-tool-evidence-list">
            @for (row of result().evidence; track $index) {
              <li class="evidence-row">
                <div class="evidence-meta">
                  <span class="evidence-page">p. {{ row.page }}</span>
                  <span class="evidence-conf">conf {{ formatConf(row.confidence) }}</span>
                </div>
                <pre class="evidence-snippet">{{ row.snippet }}</pre>
              </li>
            }
          </ul>
        }
      </section>
    </article>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .card {
        border: 1px solid var(--pl-border);
        border-radius: var(--pl-radius);
        background: var(--pl-bg-muted);
        padding: 14px 16px;
        max-width: min(720px, 100%);
        font-size: 0.92rem;
      }
      .card-header {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .card-title {
        font-weight: 600;
      }
      .card-file {
        color: var(--pl-fg-muted);
        font-size: 0.82rem;
        max-width: 280px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .badge {
        display: inline-block;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 0.72rem;
        font-weight: 600;
        text-transform: lowercase;
        letter-spacing: 0.02em;
      }
      .badge-low {
        background: var(--pl-accent-special-bg);
        color: var(--pl-accent-special-text);
        border: 1px solid var(--pl-accent-special-border);
      }
      .section {
        margin: 10px 0;
      }
      .section-title {
        margin: 0 0 6px;
        font-size: 0.82rem;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--pl-fg-muted);
        font-weight: 600;
      }
      .chips {
        margin: 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        background: var(--pl-bg);
        border: 1px solid var(--pl-border);
        border-radius: 999px;
        font-size: 0.85rem;
      }
      .chip-flag {
        font-size: 1rem;
        line-height: 1;
      }
      .chip-iso {
        color: var(--pl-fg-muted);
        font-size: 0.75rem;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.04em;
      }
      .empty {
        margin: 0;
        color: var(--pl-fg-muted);
        font-style: italic;
        font-size: 0.85rem;
      }
      .evidence {
        margin-top: 12px;
        padding-top: 10px;
        border-top: 1px dashed var(--pl-border);
      }
      .evidence-toggle {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: transparent;
        border: 0;
        color: var(--pl-fg);
        cursor: pointer;
        padding: 4px 6px;
        border-radius: 6px;
        font: inherit;
        font-size: 0.85rem;
      }
      .evidence-toggle:hover,
      .evidence-toggle:focus-visible {
        background: var(--pl-hover);
      }
      .caret {
        display: inline-block;
        transition: transform 120ms ease;
      }
      .caret-open {
        transform: rotate(90deg);
      }
      .evidence-list {
        margin: 8px 0 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .evidence-row {
        background: var(--pl-bg);
        border: 1px solid var(--pl-border);
        border-radius: 8px;
        padding: 8px 10px;
      }
      .evidence-meta {
        display: flex;
        gap: 12px;
        font-size: 0.75rem;
        color: var(--pl-fg-muted);
        margin-bottom: 4px;
      }
      .evidence-snippet {
        margin: 0;
        font-family: var(--pl-font-mono);
        font-size: 0.78rem;
        white-space: pre-wrap;
        word-break: break-word;
        line-height: 1.45;
      }
    `,
  ],
})
export class DocumentToolResultComponent {
  private readonly language = inject(LanguageService);

  readonly result = input.required<DocumentToolResult>();
  readonly toolLabel = input<string | null>(null);
  readonly fileName = input<string | null>(null);

  private readonly _evidenceOpen = signal<boolean>(false);
  readonly evidenceOpen = this._evidenceOpen.asReadonly();

  readonly lowConfidence = computed<boolean>(
    () => this.result().bestConfidence < LOW_CONFIDENCE_THRESHOLD,
  );

  readonly isOrigin = computed<boolean>(() => this.result().toolId === 'pdf-origin');

  readonly originPayload = computed<PdfOriginResult['payload'] | null>(() => {
    const r = this.result();
    if (r.toolId !== 'pdf-origin') {
      return null;
    }
    return (r as PdfOriginResult).payload;
  });

  toggleEvidence(): void {
    this._evidenceOpen.update((v) => !v);
  }

  flagOf(code: string): string {
    return iso2ToFlag(code);
  }

  /** Country name in the active UI language. */
  labelOf(code: string): string {
    return iso2ToLabel(code, this.language.lang());
  }

  chipAriaLabel(code: string): string {
    return this.labelOf(code);
  }

  formatConf(value: number): string {
    if (!Number.isFinite(value)) {
      return '—';
    }
    return `${Math.round(value * 100)}%`;
  }
}
