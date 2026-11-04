/**
 * Contracts shared between the Polder web app, API gateway, services, and agents.
 *
 * Draft of agent HTTP contract v1. Shapes may still change before v0.1.0; see
 * docs/architecture/overview.md.
 */

/** What an agent can do, as declared in its `agent.yaml` manifest. */
export type AgentCapability = 'search' | 'ask' | 'ingest' | 'media';

/** One retrieved passage, in the same shape for every agent. */
export interface SearchHit {
  /** 1-based rank within the response; used for `[n]` citations. */
  n: number;
  /** Stable document identifier within the agent. */
  docId: string;
  /** Shard the hit came from (for example, a wiki space or a project key). */
  shard: string;
  title: string;
  /** Deep link to the source document, if the agent can build one. */
  url?: string;
  /** Final score after boosts, in [0, 1]. */
  score: number;
  snippet: string;
  /** ISO 8601 timestamp of the source document's last modification. */
  modifiedAt?: string;
}

/** Response of `POST /v1/search`. */
export interface SearchResponse {
  hits: SearchHit[];
  meta: {
    agentId: string;
    /** Shards that routing selected for this query. */
    routedShards: string[];
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Runtime guard for untrusted agent responses. */
export function isSearchHit(value: unknown): value is SearchHit {
  if (!isRecord(value)) return false;
  const { n, docId, shard, title, url, score, snippet, modifiedAt } = value;
  return (
    typeof n === 'number' &&
    Number.isInteger(n) &&
    n >= 1 &&
    typeof docId === 'string' &&
    typeof shard === 'string' &&
    typeof title === 'string' &&
    (url === undefined || typeof url === 'string') &&
    typeof score === 'number' &&
    score >= 0 &&
    score <= 1 &&
    typeof snippet === 'string' &&
    (modifiedAt === undefined || typeof modifiedAt === 'string')
  );
}
