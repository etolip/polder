/**
 * Jira agent client.
 *
 * Contract:
 *   POST {endpoint}/search body: { query, top_k, project_keys? }
 *     -> { hits: [{ issue_key, project_key, status, updated, summary,
 *                   score, chunk, url, n, images? }], deeplink_base }
 *
 * Calls /search (not /ask) because the gateway runs its own fusion step.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Snippet, SnippetImage } from '@polder-ai/shared-types';

import { withRequestId } from '../common/request-context';
import { combineSignals } from '../common/abort-signals';
import type { AgentEndpointConfig } from '../config/configuration';

import { applyScoreFloor } from './score-floor';
import { GATEWAY_JIRA_CONFIG } from './gateway.tokens';
import type { AgentSearchOptions } from './confluence.client';

interface JiraSearchResponse {
  hits?: JiraHit[];
  deeplink_base?: string;
}

interface JiraHit {
  issue_key: string;
  project_key: string;
  status: string;
  updated: string;
  summary: string;
  score: number;
  chunk: string;
  // Optional — older/newer agent builds include them, but the FAISS-shard
  // hit-shape itself doesn't. We synthesize both client-side from issue_key
  // and the envelope-level deeplink_base when missing.
  url?: string;
  n?: number;
  chunk_index?: number;
  /** Issue-level attachment images; absent on shards built before the media bump. */
  images?: JiraHitImage[];
}

/** Image entry as emitted by the Jira agent (snake_case wire shape). */
interface JiraHitImage {
  media_id?: string;
  file_name?: string;
  mime?: string;
  caption?: string | null;
  width?: number | null;
  height?: number | null;
  /** Direct Jira attachment deeplink (/secure/attachment/{id}/{name}), built
   *  query-time by the agent; absent on shards predating the deeplink work. */
  source_url?: string;
}

@Injectable()
export class JiraClient {
  private readonly logger = new Logger(JiraClient.name);

  constructor(@Inject(GATEWAY_JIRA_CONFIG) private readonly cfg: AgentEndpointConfig) {}

  async search(question: string, options: AgentSearchOptions = {}): Promise<Snippet[]> {
    const headers = withRequestId(
      { 'content-type': 'application/json', accept: 'application/json' },
      options.requestId,
    );
    const res = await fetch(`${this.cfg.endpoint}/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query: question,
        top_k: options.topK ?? this.cfg.topK,
      }),
      signal: combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), options.signal),
    });
    if (!res.ok) {
      throw new Error(`jira /search returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as JiraSearchResponse;
    const hits = json.hits ?? [];
    const deeplinkBase = (json.deeplink_base ?? '').replace(/\/+$/, '');
    const mapped = hits.map((h, idx) => this.mapHit(h, idx, deeplinkBase));
    return applyScoreFloor(mapped, this.cfg.scoreFloor, this.logger, 'jira');
  }

  private mapHit(h: JiraHit, idx: number, deeplinkBase: string): Snippet {
    const seq = h.n ?? h.chunk_index ?? idx;
    const url = h.url ?? (deeplinkBase && h.issue_key ? `${deeplinkBase}/${h.issue_key}` : '');
    const images = this.mapImages(h.images);
    return {
      id: `jira-${h.issue_key ?? seq}-${seq}`,
      source: 'jira',
      title: h.summary,
      url,
      score: h.score,
      text: h.chunk,
      metadata: {
        issue_key: h.issue_key,
        project_key: h.project_key,
        status: h.status,
      },
      ...(images ? { images } : {}),
    };
  }

  /**
   * Map agent image entries onto SnippetImage, routing the bytes through the
   * API media proxy. Returns undefined when the agent sent nothing usable, so
   * text-only snippets keep the `images` key absent entirely.
   */
  private mapImages(raw: JiraHitImage[] | undefined): SnippetImage[] | undefined {
    if (!Array.isArray(raw) || raw.length === 0) {
      return undefined;
    }
    const seen = new Set<string>();
    const images: SnippetImage[] = [];
    for (const img of raw) {
      const id = img?.media_id;
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      images.push({
        id,
        url: `/api/media/jira/${id}`,
        fileName: img.file_name,
        caption: img.caption ?? null,
        mime: img.mime,
        width: img.width ?? null,
        height: img.height ?? null,
        // Same spread pattern as confluence.client.ts: absent source_url
        // (pre-deeplink shards) keeps the sourceUrl key absent entirely, so
        // the lightbox falls back to the owning snippet's issue URL.
        ...(img.source_url ? { sourceUrl: img.source_url } : {}),
      });
    }
    return images.length > 0 ? images : undefined;
  }
}
