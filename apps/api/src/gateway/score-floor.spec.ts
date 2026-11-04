/**
 * Tests for the per-agent score-floor helper.
 */

import { Logger } from '@nestjs/common';
import type { Snippet } from '@polder-ai/shared-types';

import { applyScoreFloor } from './score-floor';

function snippet(id: string, score: number): Snippet {
  return {
    id,
    source: 'jira',
    title: id,
    url: `http://x/${id}`,
    score,
    text: id,
    metadata: {},
  };
}

describe('applyScoreFloor', () => {
  let logger: Logger;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    logger = new Logger('test');
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  it('returns the input unchanged when scoreFloor is undefined', () => {
    const input = [snippet('a', 0.1), snippet('b', 0.9)];
    expect(applyScoreFloor(input, undefined, logger, 'x')).toBe(input);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns the input unchanged when scoreFloor is null', () => {
    const input = [snippet('a', 0.1)];
    expect(applyScoreFloor(input, null, logger, 'x')).toBe(input);
  });

  it('drops snippets below the threshold and logs the count', () => {
    const input = [snippet('a', 0.2), snippet('b', 0.6), snippet('c', 0.4), snippet('d', 0.9)];
    const out = applyScoreFloor(input, 0.5, logger, 'jira');
    expect(out.map((s) => s.id)).toEqual(['b', 'd']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('jira: dropped 2/4');
  });

  it('keeps snippets exactly at the threshold (>=)', () => {
    const input = [snippet('a', 0.5), snippet('b', 0.4)];
    const out = applyScoreFloor(input, 0.5, logger, 'x');
    expect(out.map((s) => s.id)).toEqual(['a']);
  });

  it('does not log when nothing is dropped', () => {
    const input = [snippet('a', 0.9), snippet('b', 0.8)];
    applyScoreFloor(input, 0.5, logger, 'x');
    expect(warn).not.toHaveBeenCalled();
  });
});
