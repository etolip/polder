/**
 * CodeTextComponent — a translated sentence with monospace parts. The
 * translator marks the parts that stay literal (a file name, a setting, a
 * group) with backticks; this renders them as `<code>`. The text is always
 * rendered as text, never as HTML.
 */

import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'pl-code-text',
  template: `@for (part of parts(); track $index) {
    @if (part.code) {
      <code [class.highlight]="highlight()">{{ part.text }}</code>
    } @else {
      <ng-container>{{ part.text }}</ng-container>
    }
  }`,
  styles: [
    `
      code {
        font-family: var(--pl-font-mono);
        font-size: 0.78rem;
      }
      code.highlight {
        background: var(--pl-bg-muted);
        border-radius: 4px;
        padding: 0 4px;
      }
    `,
  ],
})
export class CodeTextComponent {
  /** The text, with literal parts between backticks. */
  readonly text = input.required<string>();
  /** Give the literal parts a muted background. */
  readonly highlight = input(false);

  protected readonly parts = computed(() =>
    this.text()
      .split('`')
      .map((text, index) => ({ text, code: index % 2 === 1 }))
      .filter((part) => part.text !== ''),
  );
}
