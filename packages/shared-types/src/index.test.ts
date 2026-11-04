import { describe, expect, it } from 'vitest';

import { isSearchHit, type SearchHit } from './index.js';

const hit: SearchHit = {
  n: 1,
  docId: 'doc-42',
  shard: 'handbook',
  title: 'Onboarding checklist',
  url: 'https://wiki.example.test/pages/42',
  score: 0.82,
  snippet: 'Every new hire receives…',
};

describe('isSearchHit', () => {
  it('accepts a complete hit', () => {
    expect(isSearchHit(hit)).toBe(true);
  });

  it('accepts a hit without optional fields', () => {
    const { url: _url, ...withoutUrl } = hit;
    expect(isSearchHit(withoutUrl)).toBe(true);
  });

  it.each([
    ['null', null],
    ['an array', [hit]],
    ['a zero rank', { ...hit, n: 0 }],
    ['a fractional rank', { ...hit, n: 1.5 }],
    ['a score above 1', { ...hit, score: 1.2 }],
    ['a numeric url', { ...hit, url: 42 }],
    ['a missing title', { ...hit, title: undefined }],
  ])('rejects %s', (_label, value) => {
    expect(isSearchHit(value)).toBe(false);
  });
});
