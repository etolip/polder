/**
 * Runtime branding from `branding.json`: valid fields win, anything else
 * keeps the Polder default; the primary colour becomes the --pl-brand-*
 * custom properties on <html>, with a readable text colour on it.
 */

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import {
  BRANDING_URL,
  BrandingService,
  DEFAULT_BRANDING,
  contrastRatio,
  parseBranding,
  textColorOn,
} from './branding.service';

describe('parseBranding', () => {
  it('takes valid fields', () => {
    expect(
      parseBranding({
        name: '  Example Works ',
        logo: { light: 'brand/logo.svg', dark: '/brand/logo-dark.svg' },
        mark: 'brand/mark.svg',
        primaryColor: { light: '#1D4ED8', dark: '#93C5FD' },
      }),
    ).toEqual({
      name: 'Example Works',
      logo: { light: 'brand/logo.svg', dark: '/brand/logo-dark.svg' },
      mark: 'brand/mark.svg',
      primaryColor: { light: '#1D4ED8', dark: '#93C5FD' },
    });
  });

  it('keeps the default for anything missing or invalid', () => {
    expect(parseBranding(null)).toEqual(DEFAULT_BRANDING);
    expect(parseBranding([])).toEqual(DEFAULT_BRANDING);
    expect(
      parseBranding({
        name: '',
        logo: { light: 'javascript:alert(1)', dark: 'https://cdn.example.test/logo.svg' },
        mark: '//cdn.example.test/mark.svg',
        primaryColor: { light: 'red', dark: '#12345' },
      }),
    ).toEqual(DEFAULT_BRANDING);
  });
});

describe('contrast helpers', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#2a7354', '#ffffff')).toBeGreaterThan(4.5);
  });

  it('puts white on a dark fill and ink on a light one', () => {
    expect(textColorOn('#2a7354')).toBe('#ffffff');
    expect(textColorOn('#9ad3a9')).toBe('#1e3d31');
  });
});

describe('BrandingService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  });

  afterEach(() => {
    const style = document.documentElement.style;
    for (const name of ['accent', 'on-accent']) {
      style.removeProperty(`--pl-brand-${name}-light`);
      style.removeProperty(`--pl-brand-${name}-dark`);
    }
  });

  it('applies the operator colours as custom properties on <html>', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const svc = TestBed.inject(BrandingService);
    const loading = svc.load();
    TestBed.inject(HttpTestingController)
      .expectOne(BRANDING_URL)
      .flush({ name: 'Example Works', primaryColor: { light: '#1d4ed8', dark: '#fde68a' } });
    await loading;

    const style = document.documentElement.style;
    expect(svc.name()).toBe('Example Works');
    expect(style.getPropertyValue('--pl-brand-accent-light')).toBe('#1d4ed8');
    expect(style.getPropertyValue('--pl-brand-on-accent-light')).toBe('#ffffff');
    expect(style.getPropertyValue('--pl-brand-accent-dark')).toBe('#fde68a');
    expect(style.getPropertyValue('--pl-brand-on-accent-dark')).toBe('#1e3d31');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('warns about a colour below 4.5:1 but still applies it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const loading = TestBed.inject(BrandingService).load();
    TestBed.inject(HttpTestingController)
      .expectOne(BRANDING_URL)
      .flush({ primaryColor: { light: '#9ad3a9' } });
    await loading;

    expect(document.documentElement.style.getPropertyValue('--pl-brand-accent-light')).toBe(
      '#9ad3a9',
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('primaryColor.light'));
    warn.mockRestore();
  });

  it('keeps the defaults without an operator file', async () => {
    const svc = TestBed.inject(BrandingService);
    const loading = svc.load();
    TestBed.inject(HttpTestingController)
      .expectOne(BRANDING_URL)
      .flush('not found', { status: 404, statusText: 'Not Found' });
    await loading;

    expect(svc.branding()).toEqual(DEFAULT_BRANDING);
    expect(document.documentElement.style.getPropertyValue('--pl-brand-accent-light')).toBe(
      DEFAULT_BRANDING.primaryColor.light,
    );
  });
});
