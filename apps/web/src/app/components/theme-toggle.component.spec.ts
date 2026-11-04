/**
 * Unit test for `ThemeToggleComponent`.
 *
 * Verifies the inline SVG icon swaps between sun (in dark mode) and moon
 * (in light mode) so users get a visual cue beyond the text label.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ThemeService } from '../services/theme.service';
import { ThemeToggleComponent } from './theme-toggle.component';

const THEME_STORAGE_KEY = 'polder.theme';

describe('ThemeToggleComponent', () => {
  let fixture: ComponentFixture<ThemeToggleComponent>;
  let theme: ThemeService;

  // `theme.set()` persists the choice and stamps `data-theme` on <html>;
  // neither may leak into the next test or into other spec files.
  function resetThemeState(): void {
    localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.removeAttribute('data-theme');
  }

  beforeEach(resetThemeState);
  afterEach(resetThemeState);

  function build(): void {
    TestBed.configureTestingModule({
      imports: [ThemeToggleComponent],
    });
    fixture = TestBed.createComponent(ThemeToggleComponent);
    theme = TestBed.inject(ThemeService);
    fixture.detectChanges();
  }

  it('renders the moon icon when theme is light', () => {
    build();
    theme.set('light');
    fixture.detectChanges();
    const moon = fixture.nativeElement.querySelector('[data-testid="theme-icon-moon"]');
    const sun = fixture.nativeElement.querySelector('[data-testid="theme-icon-sun"]');
    expect(moon).toBeTruthy();
    expect(sun).toBeFalsy();
    expect(fixture.nativeElement.textContent).toContain('Dark');
  });

  it('renders the sun icon when theme is dark', () => {
    build();
    theme.set('dark');
    fixture.detectChanges();
    const sun = fixture.nativeElement.querySelector('[data-testid="theme-icon-sun"]');
    const moon = fixture.nativeElement.querySelector('[data-testid="theme-icon-moon"]');
    expect(sun).toBeTruthy();
    expect(moon).toBeFalsy();
    expect(fixture.nativeElement.textContent).toContain('Light');
  });

  it('names the action with an aria-label and a matching tooltip (icon-only on mobile)', () => {
    build();
    theme.set('light');
    fixture.detectChanges();
    const btn = fixture.nativeElement.querySelector(
      '[data-testid="theme-toggle"]',
    ) as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Switch to dark theme');
    expect(btn.getAttribute('title')).toBe('Switch to dark theme');
    theme.toggle();
    fixture.detectChanges();
    expect(btn.getAttribute('aria-label')).toBe('Switch to light theme');
    expect(btn.getAttribute('title')).toBe('Switch to light theme');
  });

  it('icon swaps when theme is toggled', () => {
    build();
    theme.set('light');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="theme-icon-moon"]')).toBeTruthy();
    theme.toggle();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="theme-icon-sun"]')).toBeTruthy();
  });
});
