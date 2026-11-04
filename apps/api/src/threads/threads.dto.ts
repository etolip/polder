/**
 * Manual DTO validators for the /api/threads surface — same minimal style
 * as ask.dto.ts: throw a typed error that the controller maps onto a
 * BadRequestException with an `invalid_request` ApiErrorBody.
 */

import type { CreateThreadRequest, RenameThreadRequest } from '@polder-ai/shared-types';

export class ThreadValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'ThreadValidationError';
  }
}

export function parseCreateThreadRequest(body: unknown): CreateThreadRequest {
  if (body === undefined || body === null) {
    return {};
  }
  if (typeof body !== 'object') {
    throw new ThreadValidationError('body', 'request body must be a JSON object when provided');
  }
  const b = body as Record<string, unknown>;
  const out: CreateThreadRequest = {};
  if (b['title'] !== undefined) {
    if (typeof b['title'] !== 'string' || (b['title'] as string).trim().length === 0) {
      throw new ThreadValidationError('title', 'title must be a non-empty string when provided');
    }
    out.title = (b['title'] as string).slice(0, 200);
  }
  return out;
}

export function parseRenameThreadRequest(body: unknown): RenameThreadRequest {
  if (!body || typeof body !== 'object') {
    throw new ThreadValidationError('body', 'request body must be a JSON object');
  }
  const b = body as Record<string, unknown>;
  if (typeof b['title'] !== 'string' || (b['title'] as string).trim().length === 0) {
    throw new ThreadValidationError('title', 'title is required and must be a non-empty string');
  }
  return { title: (b['title'] as string).slice(0, 200) };
}
