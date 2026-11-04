/**
 * HTTP client of the document-tools service (services/document-tools).
 *
 * Thin wrapper around Node's native `fetch` + `FormData`, following the
 * same pattern as RerankClient: X-Request-ID propagation, AbortSignal
 * composition, and per-call timeout from config. The service binds
 * 127.0.0.1:8007 by default and exposes /tools, /extract (multipart),
 * /jobs/{id} and /healthz — see the "Document tools" section of
 * shared-types for the wire contract. `GET /tools` returns each tool's
 * `label` and `description` in the service's configured language.
 *
 * Connection failures (ECONNREFUSED / timeout / DNS) bubble up to the
 * caller, who maps them to HTTP 503 `document_service_unavailable`.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  DocumentExtractResponse,
  DocumentJobStatus,
  DocumentToolsRegistryResponse,
} from '@polder-ai/shared-types';

import { combineSignals } from '../common/abort-signals';
import { withRequestId } from '../common/request-context';
import type { DocumentToolsConfig } from '../config/configuration';

import { DOCUMENT_TOOLS_CONFIG } from './documents.tokens';

export class DocumentsSidecarUnreachableError extends Error {
  constructor(cause?: unknown) {
    super('document-tools service unreachable');
    this.name = 'DocumentsSidecarUnreachableError';
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export class DocumentsSidecarHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly bodyText: string,
  ) {
    super(`document-tools service returned HTTP ${status}`);
    this.name = 'DocumentsSidecarHttpError';
  }
}

function isNetworkError(err: unknown): boolean {
  // Native fetch surfaces connection refused/DNS/timeout as `TypeError: fetch failed`
  // (with a `cause` of UND_ERR_*). AbortError wraps timeouts.
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
    if (err.name === 'TypeError' && /fetch failed/i.test(err.message)) return true;
  }
  return false;
}

@Injectable()
export class DocumentsClient {
  private readonly logger = new Logger(DocumentsClient.name);

  constructor(@Inject(DOCUMENT_TOOLS_CONFIG) private readonly cfg: DocumentToolsConfig) {}

  async listTools(
    requestId?: string,
    upstreamSignal?: AbortSignal,
  ): Promise<DocumentToolsRegistryResponse> {
    const signal = combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), upstreamSignal);
    const headers = withRequestId({ accept: 'application/json' }, requestId);
    let res: Response;
    try {
      res = await fetch(`${this.cfg.endpoint}/tools`, { method: 'GET', headers, signal });
    } catch (err) {
      if (isNetworkError(err)) throw new DocumentsSidecarUnreachableError(err);
      throw err;
    }
    if (!res.ok) {
      throw new DocumentsSidecarHttpError(res.status, await safeBody(res));
    }
    return (await res.json()) as DocumentToolsRegistryResponse;
  }

  async extract(
    args: {
      toolId: string;
      filename: string;
      mimeType: string;
      buffer: Buffer;
      options?: string;
    },
    requestId?: string,
    upstreamSignal?: AbortSignal,
  ): Promise<DocumentExtractResponse> {
    const form = new FormData();
    form.append('tool_id', args.toolId);
    if (args.options !== undefined) {
      form.append('options', args.options);
    }
    // Use a generic blob name to avoid leaking the original filename to
    // the service or downstream logs. The service identifies uploads by
    // SHA-256, never by name. Upload buffers are never backed by a
    // SharedArrayBuffer; the cast satisfies the stricter `BlobPart` typing
    // of TypeScript 5.9+ without copying the file.
    const blob = new Blob([args.buffer as Uint8Array<ArrayBuffer>], {
      type: args.mimeType,
    });
    form.append('file', blob, 'upload.bin');

    const signal = combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), upstreamSignal);
    const headers = withRequestId({ accept: 'application/json' }, requestId);

    let res: Response;
    try {
      res = await fetch(`${this.cfg.endpoint}/extract`, {
        method: 'POST',
        headers,
        body: form,
        signal,
      });
    } catch (err) {
      if (isNetworkError(err)) throw new DocumentsSidecarUnreachableError(err);
      throw err;
    }
    if (!res.ok) {
      throw new DocumentsSidecarHttpError(res.status, await safeBody(res));
    }
    return (await res.json()) as DocumentExtractResponse;
  }

  async getJob(
    jobId: string,
    requestId?: string,
    upstreamSignal?: AbortSignal,
  ): Promise<DocumentJobStatus> {
    const signal = combineSignals(AbortSignal.timeout(this.cfg.timeoutMs), upstreamSignal);
    const headers = withRequestId({ accept: 'application/json' }, requestId);

    let res: Response;
    try {
      res = await fetch(`${this.cfg.endpoint}/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers,
        signal,
      });
    } catch (err) {
      if (isNetworkError(err)) throw new DocumentsSidecarUnreachableError(err);
      throw err;
    }
    if (!res.ok) {
      throw new DocumentsSidecarHttpError(res.status, await safeBody(res));
    }
    return (await res.json()) as DocumentJobStatus;
  }
}

async function safeBody(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 512);
  } catch {
    return '';
  }
}
