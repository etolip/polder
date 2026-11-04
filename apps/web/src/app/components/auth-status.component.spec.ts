/**
 * Unit test for `AuthStatusComponent`.
 *
 * Up to 800 px the login/logout buttons are icon-only, so their names must
 * not depend on the (then hidden) text: each carries an aria-label, a title
 * tooltip and an aria-hidden icon. The username stays reachable through the
 * logout tooltip.
 */

import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { AuthService, type SessionUser } from '../services/auth.service';
import { AuthStatusComponent } from './auth-status.component';

const USER: SessionUser = { sub: 'u-1', username: 'alex', authorized: true, admin: false };

describe('AuthStatusComponent', () => {
  let fixture: ComponentFixture<AuthStatusComponent>;
  let logins: number;

  function build(opts: { enabled?: boolean; user?: SessionUser | null } = {}): HTMLElement {
    logins = 0;
    const stub: Partial<AuthService> = {
      enabled: signal(opts.enabled ?? true).asReadonly(),
      user: signal(opts.user ?? null).asReadonly(),
      loading: signal(false).asReadonly(),
      login: () => {
        logins++;
      },
      logout: () => Promise.resolve(),
    };
    TestBed.configureTestingModule({
      imports: [AuthStatusComponent],
      providers: [{ provide: AuthService, useValue: stub }],
    });
    fixture = TestBed.createComponent(AuthStatusComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders nothing when Keycloak is disabled on the gateway', () => {
    const root = build({ enabled: false });
    expect(root.querySelector('button')).toBeNull();
  });

  it('login button keeps its name and a person icon when shown icon-only', () => {
    const root = build();
    const btn = root.querySelector('[data-testid="auth-login"]') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Sign in');
    expect(btn.getAttribute('title')).toBe('Sign in');
    expect(btn.querySelector('svg.auth-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(btn.querySelector('.auth-label')?.textContent?.trim()).toBe('Sign in');
    btn.click();
    expect(logins).toBe(1);
  });

  it('logout button names the action and carries the username in its tooltip', () => {
    const root = build({ user: USER });
    expect(root.querySelector('.auth-name')?.textContent?.trim()).toBe('alex');
    const btn = root.querySelector('[data-testid="auth-logout"]') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Sign out');
    expect(btn.getAttribute('title')).toBe('Sign out (signed in as alex)');
    expect(btn.querySelector('svg.auth-icon')?.getAttribute('aria-hidden')).toBe('true');
  });
});
