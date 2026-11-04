/**
 * Web client for the document-tools flow.
 *
 * Talks to the NestJS gateway under `/api/documents/**`, which proxies to
 * the local document-tools service. The web app never speaks to that service
 * directly: the auth guard and the per-user rate limit live on the gateway.
 *
 * Surface:
 *   - listTools()          — GET /api/documents/tools          (cached on BE)
 *   - submit(file, toolId) — POST /api/documents/extract       (multipart)
 *   - pollJob(jobId, signal) — Promise that resolves with the terminal
 *                              {@link DocumentJobStatus}. Polling starts at
 *                              1 s, exponential-backed up to 3 s, and bails
 *                              after a 60 s wall-clock timeout (consistent
 *                              with the sidecar's worst-case extract budget).
 *
 * Transport: plain `fetch()` through the shared API fetch helper
 * (`http/api-transport.ts`) — same as the SSE plumbing in
 * {@link ApiService} — so cookie-based auth (Keycloak BFF cookie),
 * `X-Request-ID` and `X-User-Id` are symmetric with the rest of the FE.
 *
 * Roles and permissions: every `/api/documents/*` route is gated by the `documents` feature. A refused
 * call answers 403 with an AccessDeniedBody; like {@link ApiService}, each
 * call here then reads the body, reports the denial (ACCESS_DENIALS, so the
 * capabilities load again and the picker goes) and throws a typed
 * {@link AccessDeniedError}. Any other failure is a {@link DocumentToolsError}
 * with the status and the parsed body, whose `code` (ApiErrorBody) picks the
 * text the chat shows (`errors.api.*`).
 */

import { Service, inject } from '@angular/core';
import type {
  DocumentExtractResponse,
  DocumentJobStatus,
  DocumentTool,
  DocumentToolsRegistryResponse,
} from '@polder-ai/shared-types';

import { environment } from '../../environments/environment';
import { injectApiFetch } from '../http/api-transport';
import { AccessDeniedError, accessDeniedBody, injectReportAccessDenied } from './access.util';
import { IdentityService } from './identity.service';

/** Polling cadence (ms). Starts at 1 s, doubles up to 3 s. */
const POLL_INITIAL_MS = 1000;
const POLL_MAX_MS = 3000;
/** Wall-clock cap for the whole poll loop. */
const POLL_TIMEOUT_MS = 60_000;

@Service()
export class DocumentToolsService {
  private readonly apiFetch = injectApiFetch();
  // Side-effect: instantiates IdentityService, whose whoami bootstrap settles
  // the identity cookie the (user-scoped) document endpoints rely on.
  private readonly _identity = inject(IdentityService);
  private readonly baseUrl = environment.apiBaseUrl;
  private readonly reportAccessDenied = injectReportAccessDenied();

  /** Memoised registry — refreshed on demand via {@link reloadTools}. */
  private cachedTools: DocumentTool[] | null = null;

  /** Lazy fetch + memoise the tool registry. The BE caches for 60 s. */
  async listTools(): Promise<DocumentTool[]> {
    if (this.cachedTools) {
      return this.cachedTools;
    }
    const res = await this.apiFetch(`${this.baseUrl}/api/documents/tools`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw await this.failure(res, `tools http ${res.status}`);
    }
    const body = (await res.json()) as DocumentToolsRegistryResponse;
    this.cachedTools = body.tools ?? [];
    return this.cachedTools;
  }

  /** Force a refresh of the cached registry. */
  async reloadTools(): Promise<DocumentTool[]> {
    this.cachedTools = null;
    return this.listTools();
  }

  /** Reset memoised state — useful in tests that swap out `fetch`. */
  resetCache(): void {
    this.cachedTools = null;
  }

  /** Submit a file + tool-id to the extract endpoint. */
  async submit(file: File, toolId: string): Promise<DocumentExtractResponse> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('tool_id', toolId);
    // No Content-Type: the browser sets the multipart boundary itself.
    const res = await this.apiFetch(`${this.baseUrl}/api/documents/extract`, {
      method: 'POST',
      body: fd,
    });
    if (!res.ok) {
      // Surface BE-side validation errors (413, 415, 503) so the caller can
      // map them to the right text in the error banner.
      throw await this.failure(res, `extract http ${res.status}`);
    }
    return (await res.json()) as DocumentExtractResponse;
  }

  /** Get a single job-status snapshot. */
  async getJob(jobId: string): Promise<DocumentJobStatus> {
    const res = await this.apiFetch(
      `${this.baseUrl}/api/documents/jobs/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
    );
    if (!res.ok) {
      throw await this.failure(res, `job http ${res.status}`);
    }
    return (await res.json()) as DocumentJobStatus;
  }

  /**
   * Poll `getJob` until the job reaches a terminal state (`done` | `error`),
   * the supplied AbortSignal fires, or the global 60 s timeout elapses.
   *
   * Cadence: 1 s → 1.5 s → 2.25 s → capped at 3 s.
   */
  async pollJob(jobId: string, signal?: AbortSignal): Promise<DocumentJobStatus> {
    const start = Date.now();
    let delay = POLL_INITIAL_MS;
    while (true) {
      if (signal?.aborted) {
        throw new DocumentToolsError(0, 'aborted');
      }
      if (Date.now() - start > POLL_TIMEOUT_MS) {
        throw new DocumentToolsError(0, 'poll timeout');
      }
      const status = await this.getJob(jobId);
      if (status.status === 'done' || status.status === 'error') {
        return status;
      }
      await sleep(delay, signal);
      delay = Math.min(Math.round(delay * 1.5), POLL_MAX_MS);
    }
  }

  /**
   * The error for a non-2xx answer: a policy 403 becomes a reported
   * {@link AccessDeniedError}; anything else a {@link DocumentToolsError}
   * carrying the raw body text (or `fallback` when there is none).
   */
  private async failure(res: Response, fallback: string): Promise<Error> {
    const text = await safeText(res);
    const denied = res.status === 403 ? accessDeniedBody(parseJson(text)) : null;
    if (denied) {
      this.reportAccessDenied(denied);
      return new AccessDeniedError(denied);
    }
    return new DocumentToolsError(res.status, text || fallback, parseJson(text));
  }
}

export class DocumentToolsError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The parsed JSON body of the failed answer, or null. */
    readonly body: unknown = null,
  ) {
    super(message);
    this.name = 'DocumentToolsError';
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DocumentToolsError(0, 'aborted'));
      return;
    }
    const handle = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(handle);
      reject(new DocumentToolsError(0, 'aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseJson(text: string): unknown {
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
