import { describe, expect, it } from 'vitest';

import {
  AGENT_ID_PATTERN,
  AGENT_SOURCES,
  MAX_SNIPPET_ID_LENGTH,
  isSearchHit,
  isSnippetId,
  type SearchHit,
} from './index.js';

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

describe('AGENT_ID_PATTERN', () => {
  it('accepts every built-in agent source', () => {
    for (const source of AGENT_SOURCES) expect(AGENT_ID_PATTERN.test(source)).toBe(true);
  });

  it.each(['wiki', 'issues-2', 'a'])('accepts %s', (id) => {
    expect(AGENT_ID_PATTERN.test(id)).toBe(true);
  });

  it.each(['', 'Wiki', '2wiki', '-wiki', 'wiki_space', 'wiki space'])('rejects %j', (id) => {
    expect(AGENT_ID_PATTERN.test(id)).toBe(false);
  });
});

describe('isSnippetId', () => {
  it.each([
    'conf-1',
    'fs-2-19',
    'jira-PROJ-12-0',
    'wiki-1',
    'filesystem-2-19',
    'issues-ABC-385-0',
    'mail-archive-7',
  ])('accepts %s, whatever the agent prefix', (id) => {
    expect(isSnippetId(id)).toBe(true);
  });

  it.each([
    ['prose', 'note'],
    ['a prose prefix without a numeric tail', 'wiki-setup'],
    ['an uppercase prefix', 'Conf-1'],
    ['a missing prefix', '-1'],
    ['a trailing hyphen', 'conf-1-'],
    ['brackets', '[conf-1]'],
    ['whitespace', 'conf 1'],
  ])('rejects %s', (_label, id) => {
    expect(isSnippetId(id)).toBe(false);
  });

  it('rejects ids above MAX_SNIPPET_ID_LENGTH', () => {
    const long = `a-${'1'.repeat(MAX_SNIPPET_ID_LENGTH)}`;
    expect(isSnippetId(long)).toBe(false);
    expect(isSnippetId(long.slice(0, MAX_SNIPPET_ID_LENGTH))).toBe(true);
  });
});
