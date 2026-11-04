/**
 * Confluence agent client.
 *
 * Contract:
 *   POST {endpoint}/search  body: { query, top_k }
 *     -> { sources: [{ idx, title, space_key, page_id, url, score, snippet }] }
 *
 * Retrieval only. The agent's /ask + /job/{id} flow also generates an LLM
 * answer (tens of seconds on a shared inference server) that the gateway
 * would throw away, since it runs its own fusion step — /search skips that
 * entirely.
 *
 * Sources may additionally carry an
 * `images: [{ media_id, file_name, mime, caption, width, height, source_url }]` array.
 * Mapped defensively to `Snippet.images` via the API media proxy
 * (`/api/media/confluence/{media_id}`); absent/empty stays `undefined`.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Snippet, SnippetImage } from '@polder-ai/shared-types';

import { withRequestId } from '../common/request-context';
import { combineSignals } from '../common/abort-signals';
import type { AgentEndpointConfig } from '../config/configuration';

import { applyScoreFloor } from './score-floor';
import { GATEWAY_CONFLUENCE_CONFIG } from './gateway.tokens';

export interface AgentSearchOptions {
  topK?: number;
  requestId?: string;
  /**
   * Optional upstream abort signal (e.g. SSE client disconnect).
   * Combined with the per-call timeout via AbortSignal.any.
   */
  signal?: AbortSignal;
}

interface ConfluenceSearchResponse {
  sources?: ConfluenceSource[];
}

interface ConfluenceSource {
  idx: number;
  title: string;
  space_key: string;
  page_id: string;
  url: string;
  score: number;
  snippet: string;
  /** Optional, absent on agent versions predating media harvesting. */
  images?: ConfluenceImage[];
}

/** Wire shape of one entry in `ConfluenceSource.images`. */
interface ConfluenceImage {
  media_id: string;
  file_name?: string;
  mime?: string;
  caption?: string | null;
  width?: number | null;
  height?: number | null;
  /** Confluence attachment-preview deeplink, built query-time by the agent. */
  source_url?: string;
}

@Injectable()
export class ConfluenceClient {
  private readonly logger = new Logger(ConfluenceClient.name);

  constructor(@Inject(GATEWAY_CONFLUENCE_CONFIG) private readonly cfg: AgentEndpointConfig) {}

  async search(question: string, options: AgentSearchOptions = {}): Promise<Snippet[]> {
    const headers = withRequestId(
      { 'content-type': 'application/json', accept: 'application/json' },
      options.requestId,
    );

    const res = await fetch(`${this.cfg.endpoint}/search`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: question, top_k: options.topK ?? this.cfg.topK }),
      signal: combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), options.signal),
    });
    if (!res.ok) {
      throw new Error(`confluence /search returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as ConfluenceSearchResponse;
    const mapped = (body.sources ?? []).map((s) => this.mapSource(s));
    return applyScoreFloor(mapped, this.cfg.scoreFloor, this.logger, 'confluence');
  }

  private mapSource(s: ConfluenceSource): Snippet {
    const snippet: Snippet = {
      id: `conf-${s.idx}`,
      source: 'confluence',
      title: s.title,
      url: s.url,
      score: s.score,
      text: s.snippet,
      metadata: {
        page_id: s.page_id,
        space_key: s.space_key,
      },
    };
    const images = this.mapImages(s.images);
    if (images) snippet.images = images;
    return snippet;
  }

  /** Maps agent `images[]` to `SnippetImage[]`. Defensive: missing/empty
   *  input (or entries missing `media_id`) yields `undefined`, never `[]`. */
  private mapImages(images: ConfluenceImage[] | undefined): SnippetImage[] | undefined {
    if (!images || images.length === 0) return undefined;
    const mapped = images
      .filter(
        (img): img is ConfluenceImage =>
          !!img && typeof img.media_id === 'string' && img.media_id.length > 0,
      )
      .map((img): SnippetImage => ({
        id: img.media_id,
        url: `/api/media/confluence/${img.media_id}`,
        ...(img.file_name ? { fileName: img.file_name } : {}),
        ...(img.caption !== undefined ? { caption: img.caption } : {}),
        ...(img.mime ? { mime: img.mime } : {}),
        ...(img.width !== undefined ? { width: img.width } : {}),
        ...(img.height !== undefined ? { height: img.height } : {}),
        ...(img.source_url ? { sourceUrl: img.source_url } : {}),
      }));
    return mapped.length > 0 ? mapped : undefined;
  }
}
