/**
 * `SourcesListComponent` — the per-source rows.
 *
 * Every row renders fields the `entries` computed derives once per input
 * change (detail line, "Open" href, the visible thumbnails and the "+N"
 * overflow count), so the template makes no per-row calls on each change
 * detection pass.
 *
 * Only portable test APIs (no fake clocks or runner-specific spies), so the
 * file runs under Karma and Vitest alike.
 */

import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Snippet, SnippetImage } from '@polder-ai/shared-types';

import { SourcesListComponent } from './sources-list.component';

function image(n: number): SnippetImage {
  return { id: `img-${n}`, url: `/api/media/confluence/img-${n}`, fileName: `schema-${n}.png` };
}

const JIRA: Snippet = {
  id: 'jira-AINF-385-0',
  source: 'jira',
  title: 'AINF-385 Request a laptop',
  url: 'https://jira.example/browse/AINF-385',
  score: 0.8,
  text: 'Request a laptop.',
  metadata: { issue_key: 'AINF-385' },
};

const FILE: Snippet = {
  id: 'fs-2-19',
  source: 'filesystem',
  title: 'bap.pdf',
  url: 'file:///X:/share/plan.pdf',
  score: 0.7,
  text: 'Contents.',
  metadata: { path: 'X:\\share\\plan.pdf' }, // hygiene: allow
};

const CONFLUENCE: Snippet = {
  id: 'conf-1',
  source: 'confluence',
  title: 'Onboarding',
  url: 'https://confluence.example/pages/1',
  score: 0.9,
  text: 'Onboarding.',
  metadata: {},
  images: [1, 2, 3, 4, 5, 6].map(image),
};

describe('SourcesListComponent rows', () => {
  let fixture: ComponentFixture<SourcesListComponent>;
  let root: HTMLElement;

  function rowOf(title: string): HTMLElement {
    const row = Array.from(root.querySelectorAll<HTMLElement>('.source-rows > li')).find(
      (li) => li.querySelector('.source-title')?.textContent?.trim() === title,
    );
    if (!row) {
      throw new Error(`no row titled ${title}`);
    }
    return row;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SourcesListComponent] });
    fixture = TestBed.createComponent(SourcesListComponent);
    root = fixture.nativeElement as HTMLElement;
    fixture.componentRef.setInput('snippets', [JIRA, FILE, CONFLUENCE]);
    fixture.detectChanges();
    (root.querySelector('.sources-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('shows the issue key and links the Jira issue', () => {
    const row = rowOf('AINF-385 Request a laptop');
    expect(row.querySelector('.source-detail')?.textContent?.trim()).toBe('AINF-385');
    expect(row.querySelector('.action-link')?.getAttribute('href')).toBe(
      'https://jira.example/browse/AINF-385',
    );
  });

  it('shows the file path and links its bare drive-path form', () => {
    const row = rowOf('bap.pdf');
    expect(row.querySelector('.source-detail')?.textContent?.trim()).toBe('X:\\share\\plan.pdf'); // hygiene: allow
    expect(row.querySelector('.action-link')?.getAttribute('href')).toBe('X:/share/plan.pdf');
  });

  it('renders no detail line for a source without one', () => {
    expect(rowOf('Onboarding').querySelector('.source-detail')).toBeNull();
  });

  it('caps the thumbnails at four and sums up the rest', () => {
    const row = rowOf('Onboarding');
    expect(row.querySelectorAll('.thumb').length).toBe(4);
    const overflow = row.querySelector('.thumb-overflow');
    expect(overflow?.textContent?.trim()).toBe('+2');
    expect(overflow?.getAttribute('aria-label')).toBe('2 more images');
  });
});
