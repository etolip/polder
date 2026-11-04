/**
 * The product logo (mark plus wordmark), in the variant for the active
 * theme: the light logo on light surfaces, the dark one on dark. The files
 * come from the runtime branding (BrandingService, `branding.json`), so a
 * deployment can bring its own. The logo is never recoloured or placed on a
 * plate.
 *
 * Variants:
 *   - `sidebar` (default): 152 px wide, top left in the sidebar;
 *   - `compact`: 112 px wide, for the header of the drawer layout.
 */

import { Component, computed, inject, input } from '@angular/core';

import { BrandingService } from '../services/branding.service';
import { ThemeService } from '../services/theme.service';

export type BrandLogoVariant = 'sidebar' | 'compact';

@Component({
  selector: 'pl-brand-logo',
  host: { '[class.compact]': "variant() === 'compact'" },
  template: `
    <img
      class="logo"
      data-testid="brand-logo"
      [src]="src()"
      [alt]="branding.name()"
      width="244"
      height="64"
      decoding="async"
    />
  `,
  styles: [
    `
      :host {
        display: flex;
        align-items: center;
      }
      .logo {
        display: block;
        width: 152px;
        height: auto;
      }
      :host(.compact) .logo {
        width: 112px;
      }
    `,
  ],
})
export class BrandLogoComponent {
  protected readonly branding = inject(BrandingService);
  private readonly theme = inject(ThemeService);

  readonly variant = input<BrandLogoVariant>('sidebar');

  protected readonly src = computed(() => {
    const logo = this.branding.branding().logo;
    return this.theme.theme() === 'dark' ? logo.dark : logo.light;
  });
}
