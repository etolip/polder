/**
 * Full-screen notice for a user without any access (any more): the
 * capabilities say `basis: 'none'`, or a policy 403 said `no_access_role` —
 * e.g. the role that let them in has been deleted since they signed in.
 *
 * Styled and trapped like the login overlay: a blocking card with one
 * button, "Sign in again", which starts a fresh login, so a group that
 * was granted in the meantime counts. Focus moves to the button when the
 * card appears; Tab and Shift+Tab stay on it. Renders nothing while access
 * control is off.
 */

import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { AuthService } from '../services/auth.service';
import { BrandingService } from '../services/branding.service';
import { CapabilitiesService } from '../services/capabilities.service';
import { trapTabKey } from './dialog-focus.util';

@Component({
  selector: 'pl-access-blocked-overlay',
  imports: [TranslocoPipe],
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  template: `
    @if (blocked()) {
      <div
        class="overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="access-blocked-title"
        aria-describedby="access-blocked-body"
        data-testid="access-blocked-overlay"
      >
        <div class="card">
          <h2 id="access-blocked-title" class="title">
            {{ 'auth.blocked.title' | transloco: { product: branding.name() } }}
          </h2>
          <p id="access-blocked-body" class="body">
            {{ 'auth.blocked.body' | transloco: { product: branding.name() } }}
          </p>
          <button
            #action
            type="button"
            class="login-btn"
            data-testid="access-blocked-login"
            (click)="auth.login()"
          >
            {{ 'auth.signInAgain' | transloco }}
          </button>
        </div>
      </div>
    }
  `,
  styles: [
    `
      .overlay {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.55);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1000;
      }
      .card {
        background: var(--pl-bg);
        color: var(--pl-fg);
        border: 1px solid var(--pl-border);
        border-radius: 12px;
        padding: 28px 32px;
        max-width: 420px;
        margin: 0 16px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
      }
      .title {
        margin: 0 0 12px 0;
        font-size: 1.15rem;
        font-weight: 600;
      }
      .body {
        margin: 0 0 20px 0;
        font-size: 0.92rem;
        line-height: 1.5;
        color: var(--pl-fg-muted);
      }
      .login-btn {
        background: var(--pl-accent);
        color: var(--pl-on-accent);
        border: 0;
        padding: 10px 20px;
        border-radius: 8px;
        font-size: 0.92rem;
        font-weight: 500;
        cursor: pointer;
      }
      .login-btn:hover {
        filter: brightness(1.1);
      }
    `,
  ],
})
export class AccessBlockedOverlayComponent {
  protected readonly auth = inject(AuthService);
  protected readonly branding = inject(BrandingService);
  private readonly capabilities = inject(CapabilitiesService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly action = viewChild<ElementRef<HTMLButtonElement>>('action');

  protected readonly blocked = computed(() => this.capabilities.blocked());

  constructor() {
    // The card covers the page: take focus along once it has rendered.
    afterRenderEffect(() => {
      const button = this.action()?.nativeElement;
      if (button) {
        untracked(() => button.focus());
      }
    });
  }

  /** Document-level keydown (host listener): while shown, Tab stays in the card. */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (!this.blocked()) {
      return;
    }
    const overlay = this.host.nativeElement.querySelector<HTMLElement>('[role="dialog"].overlay');
    if (overlay) {
      trapTabKey(event, overlay);
    }
  }
}
