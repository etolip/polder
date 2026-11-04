/**
 * Internal wire contract between the gateway and the rerank service.
 *
 * Mirrors `services/rerank/src/polder_rerank/schema.py`. Kept private to the
 * API (no shared-types DTO) because the web app never sees these payloads —
 * the gateway only exposes the reranked top-K via the existing fusion
 * snippets array on the SSE done event.
 */

export interface RerankDocument {
  id: string;
  text: string;
}

export interface RerankRequest {
  query: string;
  documents: RerankDocument[];
  /** Optional override of the service's configured topKAfterRerank. */
  topK?: number;
}

export interface RankedDocument {
  id: string;
  score: number;
}

export interface RerankResponse {
  ranked: RankedDocument[];
}
