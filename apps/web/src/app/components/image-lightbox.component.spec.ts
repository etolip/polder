/**
 * `ImageLightboxComponent` — two-way `ref` model and focus handling.
 *
 * Mounted in a small host that binds `[(ref)]` to a signal, the way the chat
 * page does: every way of closing (button, backdrop, Escape) must clear the
 * host's signal, and focus moves to the close button on open and back to the
 * trigger on close (after the render, via `afterRenderEffect`).
 *
 * Only portable test APIs (no fake clocks or runner-specific spies), so the
 * file runs under Karma and Vitest alike.
 */

import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Snippet, SnippetImage } from '@polder-ai/shared-types';

import { ImageLightboxComponent, type SnippetImageRef } from './image-lightbox.component';

const IMAGE: SnippetImage = {
  id: 'img-1',
  url: '/api/media/confluence/img-1',
  fileName: 'schema.png',
  caption: 'Architecture diagram',
};

const SNIPPET: Snippet = {
  id: 'conf-1',
  source: 'confluence',
  title: 'Onboarding',
  url: 'https://confluence.example/pages/1',
  score: 0.9,
  text: 'Onboarding procedure.',
  metadata: { page_id: '1', space_key: 'HR' },
};

@Component({
  imports: [ImageLightboxComponent],
  template: `
    <button type="button" class="trigger">Open image</button>
    <pl-image-lightbox [(ref)]="ref" />
  `,
})
class LightboxHostComponent {
  readonly ref = signal<SnippetImageRef | null>(null);
}

describe('ImageLightboxComponent', () => {
  let fixture: ComponentFixture<LightboxHostComponent>;
  let host: LightboxHostComponent;
  let root: HTMLElement;

  async function render(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function open(): Promise<void> {
    host.ref.set({ image: IMAGE, snippet: SNIPPET });
    await render();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [LightboxHostComponent] });
    fixture = TestBed.createComponent(LightboxHostComponent);
    host = fixture.componentInstance;
    root = fixture.nativeElement as HTMLElement;
    await render();
  });

  afterEach(() => fixture.destroy());

  it('moves focus to the close button on open and back to the trigger on close', async () => {
    const trigger = root.querySelector('.trigger') as HTMLButtonElement;
    trigger.focus();

    await open();
    expect(document.activeElement?.classList.contains('close-btn')).toBe(true);

    (root.querySelector('.close-btn') as HTMLButtonElement).click();
    await render();

    expect(host.ref()).toBeNull();
    expect(root.querySelector('.dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('clears the bound ref on Escape', async () => {
    await open();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await render();

    expect(host.ref()).toBeNull();
    expect(root.querySelector('.dialog')).toBeNull();
  });

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    await open();
    const close = root.querySelector('.close-btn') as HTMLButtonElement;
    const link = root.querySelector('.open-source') as HTMLAnchorElement;
    expect(document.activeElement).toBe(close);
    const press = (shiftKey: boolean): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      document.activeElement!.dispatchEvent(event);
      return event;
    };

    // Shift+Tab from the first control wraps to the last one...
    expect(press(true).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(link);
    // ...and Tab from the last one back to the first, never to the page.
    expect(press(false).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  });

  it('closes on a backdrop click, not on a click inside the dialog', async () => {
    await open();

    (root.querySelector('.dialog') as HTMLElement).click();
    await render();
    expect(host.ref()).not.toBeNull();

    (root.querySelector('.backdrop') as HTMLElement).click();
    await render();
    expect(host.ref()).toBeNull();
  });
});
