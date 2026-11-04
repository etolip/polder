/**
 * `ErrorBannerComponent` copy and naming: the short offline text (it has to
 * fit two lines on a 360 px phone; the layout itself is checked in a real
 * browser by the smoke run) and a "Retry now" button whose accessible name
 * contains its visible text, so voice control can target it (WCAG 2.5.3).
 *
 * Portable on purpose (plain describe/it/expect with a hand-written stub, no
 * runner-specific spies or clocks), so it runs unchanged under Karma/Jasmine
 * and Vitest.
 */

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ConnectivityService } from '../services/connectivity.service';
import { ErrorBannerComponent } from './error-banner.component';

describe('ErrorBannerComponent copy', () => {
  let probes: number;

  function render(): HTMLElement {
    probes = 0;
    const connectivity: Partial<ConnectivityService> = {
      showOfflineBanner: signal(true).asReadonly(),
      probeOnce: () => {
        probes++;
        return Promise.resolve();
      },
    };
    TestBed.configureTestingModule({
      imports: [ErrorBannerComponent],
      providers: [{ provide: ConnectivityService, useValue: connectivity }],
    });
    const fixture = TestBed.createComponent(ErrorBannerComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('says briefly that the server is unreachable and retried automatically', () => {
    const text = (render().querySelector('.text')?.textContent ?? '').replace(/\s+/g, ' ').trim();
    expect(text).toBe('No connection to the server. Retrying every 10 seconds.');
  });

  it('names the probe button with its visible text first', () => {
    const button = render().querySelector<HTMLButtonElement>('.probe-btn')!;
    const visible = button.textContent?.trim() ?? '';
    expect(visible).toBe('Retry now');
    expect(button.getAttribute('aria-label')?.startsWith(visible)).toBe(true);
  });

  it('probes once per click', () => {
    render().querySelector<HTMLButtonElement>('.probe-btn')!.click();
    expect(probes).toBe(1);
  });
});
