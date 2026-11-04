/**
 * Runtime branding: product name, logo files and primary colour.
 *
 * Read once at start-up from `branding.json` next to `index.html`
 * (`public/branding.json` in the source tree, a plain file in the build
 * output), so operators can rebrand a deployment by replacing that file and
 * the images it points to, without rebuilding the app. A missing or invalid
 * file, or an invalid field, keeps the Polder defaults for that field.
 *
 * The primary colour becomes `--pl-brand-accent-light/-dark` on `<html>`
 * (tokens.css prefers them over its defaults), together with a text colour
 * for it (`--pl-brand-on-accent-*`): white or ink, whichever contrasts more.
 * A colour below 4.5:1 against that text, or against the theme's page
 * background, is still applied, with a console warning.
 */

import { HttpClient } from '@angular/common/http';
import {
  DOCUMENT,
  type EnvironmentProviders,
  Service,
  inject,
  provideAppInitializer,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Branding {
  /** Product name: logo alt text and page titles. */
  name: string;
  /** Logo with wordmark, per theme. */
  logo: { light: string; dark: string };
  /** The square mark without wordmark. */
  mark: string;
  /** Primary colour per theme, `#rrggbb`. */
  primaryColor: { light: string; dark: string };
}

export const DEFAULT_BRANDING: Branding = {
  name: 'Polder',
  logo: { light: 'images/polder-logo.svg', dark: 'images/polder-logo-dark.svg' },
  mark: 'images/polder-mark.svg',
  primaryColor: { light: '#2A7354', dark: '#9AD3A9' },
};

/** Where the operator file is served, relative to the base href. */
export const BRANDING_URL = 'branding.json';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const INK = '#1e3d31';
const WHITE = '#ffffff';
/** Page backgrounds of tokens.css, for the contrast warning. */
const PAGE_BG = { light: '#fafbf8', dark: '#111a16' } as const;

@Service()
export class BrandingService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly state = signal<Branding>(DEFAULT_BRANDING);

  readonly branding = this.state.asReadonly();
  readonly name = (): string => this.state().name;

  /** Loads `branding.json` and applies it; never fails (defaults stay on any error). */
  async load(): Promise<void> {
    try {
      const raw = await firstValueFrom(this.http.get<unknown>(BRANDING_URL));
      this.state.set(parseBranding(raw));
    } catch {
      // No operator file (or an unreadable one): the defaults stay.
    }
    this.applyColors(this.state());
  }

  private applyColors(branding: Branding): void {
    const style = this.document.documentElement.style;
    for (const theme of ['light', 'dark'] as const) {
      const accent = branding.primaryColor[theme];
      const on = textColorOn(accent);
      style.setProperty(`--pl-brand-accent-${theme}`, accent);
      style.setProperty(`--pl-brand-on-accent-${theme}`, on);
      const onRatio = contrastRatio(accent, on);
      const bgRatio = contrastRatio(accent, PAGE_BG[theme]);
      if (onRatio < 4.5 || bgRatio < 4.5) {
        console.warn(
          `[branding] primaryColor.${theme} ${accent}: ${onRatio.toFixed(1)}:1 for text on it, ` +
            `${bgRatio.toFixed(1)}:1 as text on the page; WCAG AA needs 4.5:1.`,
        );
      }
    }
  }
}

/** Loads the branding before the first screen renders. */
export function provideBranding(): EnvironmentProviders {
  return provideAppInitializer(() => inject(BrandingService).load());
}

/** Takes the valid fields of an operator file; everything else keeps its default. */
export function parseBranding(raw: unknown): Branding {
  const src = isRecord(raw) ? raw : {};
  const logo = isRecord(src['logo']) ? src['logo'] : {};
  const color = isRecord(src['primaryColor']) ? src['primaryColor'] : {};
  return {
    name: text(src['name'], DEFAULT_BRANDING.name),
    logo: {
      light: assetUrl(logo['light'], DEFAULT_BRANDING.logo.light),
      dark: assetUrl(logo['dark'], DEFAULT_BRANDING.logo.dark),
    },
    mark: assetUrl(src['mark'], DEFAULT_BRANDING.mark),
    primaryColor: {
      light: hexColor(color['light'], DEFAULT_BRANDING.primaryColor.light),
      dark: hexColor(color['dark'], DEFAULT_BRANDING.primaryColor.dark),
    },
  };
}

/** White or ink, whichever contrasts more with `hex`. */
export function textColorOn(hex: string): string {
  return contrastRatio(hex, WHITE) >= contrastRatio(hex, INK) ? WHITE : INK;
}

/** WCAG 2 contrast ratio of two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 60) : fallback;
}

function hexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX_COLOR.test(value.trim()) ? value.trim() : fallback;
}

/**
 * A logo URL: a path on the web app's own origin, relative (`images/x.svg`)
 * or absolute (`/brand/x.svg`). URLs with a scheme or another host are
 * refused: the app is local-first and loads nothing from elsewhere.
 */
function assetUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    return fallback;
  }
  const url = value.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.includes('\\')
    ? fallback
    : url;
}
