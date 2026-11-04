/**
 * Error-banner contract.
 *
 * Verifies the banner is hidden while the connectivity service reports
 * online or has not probed yet, and visible with the right copy when
 * offline. Uses a stub ConnectivityService so we don't actually fetch.
 */

import { Injectable, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ErrorBannerComponent } from './error-banner.component';
import { ConnectivityService } from '../services/connectivity.service';

@Injectable()
class StubConnectivity {
  private readonly _online = signal<boolean>(true);
  private readonly _probed = signal<boolean>(false);
  readonly online = this._online.asReadonly();
  readonly probed = this._probed.asReadonly();
  readonly showOfflineBanner = () => this._probed() && !this._online();

  setOnline(v: boolean): void {
    this._online.set(v);
  }
  setProbed(v: boolean): void {
    this._probed.set(v);
  }

  probeOnce = vi.fn(() => Promise.resolve());
}

describe('ErrorBannerComponent', () => {
  let stub: StubConnectivity;

  beforeEach(() => {
    stub = new StubConnectivity();
    TestBed.configureTestingModule({
      imports: [ErrorBannerComponent],
      providers: [{ provide: ConnectivityService, useValue: stub }],
    });
  });

  it('renders nothing when online and probed', () => {
    stub.setProbed(true);
    stub.setOnline(true);
    const fix = TestBed.createComponent(ErrorBannerComponent);
    fix.detectChanges();
    expect(fix.nativeElement.querySelector('[data-testid="error-banner-offline"]')).toBeNull();
  });

  it('renders nothing while no probe has happened yet', () => {
    stub.setProbed(false);
    stub.setOnline(false);
    const fix = TestBed.createComponent(ErrorBannerComponent);
    fix.detectChanges();
    expect(fix.nativeElement.querySelector('[data-testid="error-banner-offline"]')).toBeNull();
  });

  it('renders the offline banner with role=status when probed and offline', () => {
    stub.setProbed(true);
    stub.setOnline(false);
    const fix = TestBed.createComponent(ErrorBannerComponent);
    fix.detectChanges();
    const el: HTMLElement = fix.nativeElement.querySelector('[data-testid="error-banner-offline"]');
    expect(el).not.toBeNull();
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.textContent).toContain('No connection');
  });

  it('triggers a manual probe when "Retry now" is clicked', () => {
    stub.setProbed(true);
    stub.setOnline(false);
    const fix = TestBed.createComponent(ErrorBannerComponent);
    fix.detectChanges();
    const btn: HTMLButtonElement = fix.nativeElement.querySelector('.probe-btn');
    btn.click();
    expect(stub.probeOnce).toHaveBeenCalled();
  });
});
