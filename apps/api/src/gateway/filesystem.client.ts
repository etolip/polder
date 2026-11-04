/**
 * Filesystem agent client (agents/filesystem, default port 7777).
 *
 * Contract (agents/filesystem/src/polder_agent_filesystem/server/app.py):
 *   POST {endpoint}/search body: { query, top_k (1..50), domains? }
 *     -> { hits: [{ title, domain, relpath, abspath, extension, mtime,
 *                   modified_at, created_at, url, path, chunk, chunk_index,
 *                   score, images }] }
 *
 * The gateway sends no `domains`, so the agent routes the query itself. The
 * agent builds `url` (file:// URI, UNC or drive path, per its links config)
 * and `path` (human-readable, copy-paste target) server-side; the gateway
 * passes both through untouched.
 *
 * `images` holds the images embedded in the document the chunk came from
 * (always present on current agents, possibly empty; absent on old shards).
 * The bytes are never proxied here: each entry becomes a
 * `/api/media/filesystem/{media_id}` URL that the MediaModule streams from the
 * agent's `GET /media/{media_id}` on demand, so a search response stays
 * JSON-sized.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Snippet, SnippetImage } from '@polder-ai/shared-types';

import { withRequestId } from '../common/request-context';
import { combineSignals } from '../common/abort-signals';
import type { AgentEndpointConfig } from '../config/configuration';

import { applyScoreFloor } from './score-floor';
import { GATEWAY_FILESYSTEM_CONFIG } from './gateway.tokens';
import type { AgentSearchOptions } from './confluence.client';

interface FilesystemSearchResponse {
  hits?: FilesystemHit[];
}

interface FilesystemHit {
  title: string;
  domain: string;
  relpath: string;
  abspath: string;
  extension: string;
  url?: string;
  path?: string;
  modified_at?: string;
  created_at?: string;
  chunk: string;
  chunk_index?: number;
  score: number;
  images?: FilesystemHitImage[];
}

interface FilesystemHitImage {
  media_id?: string;
  file_name?: string;
  mime?: string;
  caption?: string | null;
  width?: number | null;
  height?: number | null;
}

@Injectable()
export class FilesystemClient {
  private readonly logger = new Logger(FilesystemClient.name);

  constructor(@Inject(GATEWAY_FILESYSTEM_CONFIG) private readonly cfg: AgentEndpointConfig) {}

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
      throw new Error(`filesystem /search returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as FilesystemSearchResponse;
    const mapped = (json.hits ?? []).map((h, idx) => this.mapHit(h, idx));
    return applyScoreFloor(mapped, this.cfg.scoreFloor, this.logger, 'filesystem');
  }

  private mapHit(h: FilesystemHit, idx: number): Snippet {
    const images = this.mapImages(h.images);
    return {
      id: `fs-${idx}-${h.chunk_index ?? 0}`,
      source: 'filesystem',
      title: h.title || h.relpath,
      url: h.url ?? '',
      score: h.score,
      text: h.chunk,
      metadata: {
        domain: h.domain,
        relpath: h.relpath,
        path: h.path ?? h.abspath,
        extension: h.extension,
        modified_at: h.modified_at ?? '',
        created_at: h.created_at ?? '',
      },
      ...(images ? { images } : {}),
    };
  }

  /**
   * Map agent `images[]` to SnippetImage. Defensive on purpose: shards built
   * before image harvesting have no field at all, and an entry without a
   * media_id has no URL to point at, so it is dropped rather than rendered as
   * a broken thumbnail. Returns undefined when nothing survives.
   */
  private mapImages(images: FilesystemHitImage[] | undefined): SnippetImage[] | undefined {
    if (!Array.isArray(images) || images.length === 0) {
      return undefined;
    }
    const mapped = images
      .filter((img): img is FilesystemHitImage & { media_id: string } => !!img?.media_id)
      .map((img) => ({
        id: img.media_id,
        url: `/api/media/filesystem/${img.media_id}`,
        fileName: img.file_name ?? undefined,
        caption: img.caption ?? null,
        mime: img.mime ?? undefined,
        width: img.width ?? null,
        height: img.height ?? null,
      }));
    return mapped.length > 0 ? mapped : undefined;
  }
}
