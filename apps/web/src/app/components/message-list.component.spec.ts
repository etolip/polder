/**
 * Unit tests for `MessageListComponent`'s onboarding: the empty chat shows the
 * example prompts in the active language, and a pick emits the translated text.
 */

import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TRANSLATIONS } from '../../testing/i18n-testing';
import { MessageListComponent } from './message-list.component';

describe('MessageListComponent onboarding', () => {
  let fixture: ComponentFixture<MessageListComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [MessageListComponent] });
    fixture = TestBed.createComponent(MessageListComponent);
    fixture.componentRef.setInput('messages', []);
    fixture.detectChanges();
  });

  it('shows the title and one chip per example prompt', () => {
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.empty-title')?.textContent?.trim()).toBe('Ask your first question');
    expect(root.querySelectorAll('.prompt-chip').length).toBe(4);
    expect(root.querySelector('.prompt-chips')?.getAttribute('aria-label')).toBe(
      'Example questions',
    );
  });

  it('emits the translated prompt text when a chip is picked', () => {
    const picked: string[] = [];
    fixture.componentInstance.promptPick.subscribe((p) => picked.push(p));
    const chip = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '.prompt-chip',
    )!;
    chip.click();
    const prompts = (
      TRANSLATIONS['en'] as { chat: { onboarding: { prompts: { onboarding: string } } } }
    ).chat.onboarding.prompts;
    expect(picked).toEqual([prompts.onboarding]);
    expect(chip.textContent?.trim()).toBe(prompts.onboarding);
  });
});
