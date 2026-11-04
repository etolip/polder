/**
 * Per-agent relevance threshold helper.
 *
 * Drops snippets whose score falls below `agents.{source}.scoreFloor` (when
 * set) BEFORE they reach rerank/fusion. Pure function so each agent client
 * applies it identically and the unit-tests can drive it directly without
 * spinning up the client. A WARN log line is emitted whenever snippets are
 * dropped, so operators can spot a too-aggressive threshold without
 * mining metrics.
 */

import type { Logger } from '@nestjs/common';
import type { Snippet } from '@polder-ai/shared-types';

export function applyScoreFloor(
  snippets: Snippet[],
  scoreFloor: number | undefined | null,
  logger: Logger,
  source: string,
): Snippet[] {
  if (scoreFloor === undefined || scoreFloor === null || !Number.isFinite(scoreFloor)) {
    return snippets;
  }
  const kept: Snippet[] = [];
  let dropped = 0;
  for (const s of snippets) {
    if (s.score >= scoreFloor) {
      kept.push(s);
    } else {
      dropped += 1;
    }
  }
  if (dropped > 0) {
    logger.warn(
      `${source}: dropped ${dropped}/${snippets.length} snippet(s) below scoreFloor=${scoreFloor}`,
    );
  }
  return kept;
}
