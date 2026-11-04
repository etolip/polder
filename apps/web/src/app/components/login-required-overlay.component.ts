/**
 * Full-screen login overlay.
 *
 * Renders `AuthService.loginView()` (decided in `services/login-flow.ts`):
 *
 *   - `redirecting` — the automatic sign-in is under way: a calm, opaque
 *     "Signing you in…" screen without a button, announced through a polite
 *     live region that is always in the DOM;
 *   - `manual` — a blocking card with a fixed title and text per reason
 *     (loop guard, signed out, no access, failed or cancelled sign-in,
 *     expired or outdated session, plain sign-in required) and one button;
 *   - `hidden` — nothing: sign-in disabled, signed in, the first probe still
 *     in flight, or the gateway not reached yet (the offline banner covers
 *     that).
 *
 * The texts are translation keys: the reasons that come from an API code
 * (`?auth_error=`, a 401 code) use `errors.auth.*`, the others `auth.login.*`.
 *
 * The page behind stays mounted but unusable because the overlay covers it
 * and intercepts input; Tab and Shift+Tab stay on the card's button (the
 * dialogs' shared trap), and while redirecting Tab does nothing, so keyboard
 * focus never moves to the page behind either. No text comes from the URL:
 * a callback error only selects one of the fixed texts below.
 */

import { Component, ElementRef, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { authCallbackErrorKey, sessionErrorKey } from '../i18n/error-texts';
import { AuthService } from '../services/auth.service';
import { BrandingService } from '../services/branding.service';
import type { LoginReason } from '../services/login-flow';
import { trapTabKey } from './dialog-focus.util';

/** Translation keys of the card per reason. */
interface LoginCopy {
  title: string;
  body: string;
  action: string;
}

const LOGIN_COPY: Readonly<Record<LoginReason, LoginCopy>> = {
  required: {
    title: 'auth.login.required.title',
    body: 'auth.login.required.body',
    action: 'auth.signIn',
  },
  loop: {
    title: 'auth.login.loop.title',
    body: 'auth.login.loop.body',
    action: 'auth.signInAgain',
  },
  'logged-out': {
    title: 'auth.login.loggedOut.title',
    body: 'auth.login.loggedOut.body',
    action: 'auth.signInAgain',
  },
  forbidden: callbackCopy('forbidden', 'auth.tryAgain'),
  failed: callbackCopy('failed', 'auth.signInAgain'),
  cancelled: callbackCopy('cancelled', 'auth.signIn'),
  expired: sessionCopy('session_invalid'),
  outdated: sessionCopy('session_outdated'),
};

function callbackCopy(code: string, action: string): LoginCopy {
  const key = authCallbackErrorKey(code);
  return { title: `${key}.title`, body: `${key}.body`, action };
}

function sessionCopy(code: string): LoginCopy {
  const key = sessionErrorKey(code);
  return { title: `${key}.title`, body: `${key}.body`, action: 'auth.signInAgain' };
}

/** Translation key of the calm "signing you in" text. */
export const REDIRECTING_KEY = 'auth.redirecting';

@Component({
  selector: 'pl-login-required-overlay',
  imports: [TranslocoPipe],
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
  template: `
    <!-- Always present, so the redirect message is announced when it appears. -->
    <div class="live" role="status" aria-live="polite" data-testid="login-status">
      @if (redirecting()) {
        <div class="overlay overlay-calm" data-testid="login-redirecting">
          <span class="spinner" aria-hidden="true"></span>
          <p class="calm-text">{{ redirectingKey | transloco }}</p>
        </div>
      }
    </div>
    @if (copy(); as c) {
      <div
        class="overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-required-title"
        aria-describedby="login-required-body"
        data-testid="login-required-overlay"
        [attr.data-reason]="reason()"
      >
        <div class="card">
          <h2 id="login-required-title" class="title">
            {{ c.title | transloco: { product: branding.name() } }}
          </h2>
          <p id="login-required-body" class="body">
            {{ c.body | transloco: { product: branding.name() } }}
          </p>
          <button
            type="button"
            class="login-btn"
            data-testid="login-required-button"
            (click)="auth.login()"
          >
            {{ c.action | transloco }}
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
      /* Opaque: the page behind is about to be left, so it is not shown. */
      .overlay-calm {
        background: var(--pl-bg);
        color: var(--pl-fg-muted);
        flex-direction: column;
        gap: 14px;
      }
      .calm-text {
        margin: 0;
        font-size: 0.95rem;
      }
      .spinner {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        border: 2px solid var(--pl-border);
        border-top-color: var(--pl-accent);
        animation: login-spin 900ms linear infinite;
      }
      @keyframes login-spin {
        to {
          transform: rotate(360deg);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation: none;
        }
      }
      .card {
        background: var(--pl-bg);
        color: var(--pl-fg);
        border: 1px solid var(--pl-border);
        border-radius: 12px;
        padding: 28px 32px;
        max-width: 420px;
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
export class LoginRequiredOverlayComponent {
  protected readonly auth = inject(AuthService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly branding = inject(BrandingService);
  protected readonly redirectingKey = REDIRECTING_KEY;
  protected readonly redirecting = computed(() => this.auth.loginView().kind === 'redirecting');
  protected readonly reason = computed(() => {
    const view = this.auth.loginView();
    return view.kind === 'manual' ? view.reason : null;
  });
  protected readonly copy = computed(() => {
    const reason = this.reason();
    return reason ? LOGIN_COPY[reason] : null;
  });

  /** Document-level keydown (host listener): while shown, Tab stays in the overlay. */
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (this.redirecting()) {
      // Nothing to reach while the browser leaves for the login page.
      if (event.key === 'Tab') {
        event.preventDefault();
      }
      return;
    }
    if (!this.copy()) {
      return;
    }
    const overlay = this.host.nativeElement.querySelector<HTMLElement>('[role="dialog"].overlay');
    if (overlay) {
      trapTabKey(event, overlay);
    }
  }
}
