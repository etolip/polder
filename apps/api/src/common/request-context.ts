/**
 * Helpers for propagating the X-Request-ID correlation header across the
 * gateway -> agent and gateway -> fusion calls.
 *
 * The CorrelationIdMiddleware sets `req.id` early in the pipeline; downstream
 * services (Nest controllers + clients) read it via `requestIdFromHeaders`
 * or pass it explicitly to the gateway/fusion services.
 */

import type { Request } from 'express';

import { CORRELATION_HEADER } from './correlation-id.middleware';

export function requestIdFromHeaders(req: Request): string {
  const fromMiddleware = (req as Request & { id?: string }).id;
  if (fromMiddleware && fromMiddleware.length > 0) {
    return fromMiddleware;
  }
  const header = req.header(CORRELATION_HEADER);
  return header && header.length > 0 ? header : '';
}

/** Build outgoing headers, propagating X-Request-ID when present. */
export function withRequestId(
  baseHeaders: Record<string, string>,
  requestId: string | undefined,
): Record<string, string> {
  if (!requestId) {
    return baseHeaders;
  }
  return { ...baseHeaders, [CORRELATION_HEADER]: requestId };
}
