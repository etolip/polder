/**
 * MediaController — proxies GET /api/media/:source/:mediaId to the owning
 * agent's `GET /media/{mediaId}` endpoint and returns the image bytes
 * to the caller.
 *
 * Guarded by the same global AuthGuard + UserThrottlerGuard as every other
 * /api/** route (see app.module.ts).
 *
 * Errors are ApiErrorBody objects with a `media_*` code (see shared-types).
 *
 * Roles and permissions: an image is
 * served only when its source is granted to the user — checked here, before
 * MediaService, so a refused source never reaches its agent (403
 * AccessDeniedBody). A path segment that is no agent source at all is not a
 * policy question: MediaService answers it with its usual 400. With
 * access.enabled false every configured agent is granted.
 *
 * Caching: `Cache-Control: private, no-cache`. The browser keeps the bytes
 * but revalidates every use, so a role that loses a source stops seeing its
 * images at once instead of until a one-year cache expires. Revalidation is
 * cheap: `mediaId` is a content-addressed sha256, so a matching If-None-Match
 * is answered 304 here without calling the agent (see revalidatedEtag) — but
 * only after the access check and the id validation, so a user who lost the
 * source gets 403, never 304.
 *
 * `?w=` asks the agent for a downscaled thumbnail (the UI paints 96 px tiles
 * and has no use for a multi-megabyte original). The agent decides whether it
 * can honor that — svg, animated gif and already-small sources come back
 * unchanged — which is why the ETag is forwarded rather than reconstructed
 * here: it is the only thing that says which of the two we actually got.
 */

import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AGENT_SOURCES } from '@polder-ai/shared-types';
import type { AgentSource, ApiErrorBody, ApiErrorCode } from '@polder-ai/shared-types';

import { AccessPolicyService } from '../access/access-policy.service';
import { requestIdFromHeaders } from '../common/request-context';

import {
  MediaNotFoundError,
  MediaService,
  MediaUpstreamRejectedError,
  MediaUpstreamUnreachableError,
  MediaValidationError,
  parseVariantWidth,
  revalidatedEtag,
} from './media.service';

@Controller('api/media')
export class MediaController {
  constructor(
    private readonly service: MediaService,
    private readonly policy: AccessPolicyService,
  ) {}

  @Get(':source/:mediaId')
  async get(
    @Param('source') source: string,
    @Param('mediaId') mediaId: string,
    @Query('w') requestedWidth: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    // Only a known source name reaches the policy (and its denial log line);
    // anything else is MediaService's 400 below.
    if (isAgentSource(source)) {
      const access = await this.policy.forRequest(req);
      this.policy.assertSource(access, source, req);
    }

    const width = parseVariantWidth(requestedWidth);
    let media;
    try {
      // Validate before a 304 as well: a malformed id or an unconfigured
      // source stays a 400, whatever If-None-Match says.
      this.service.validate(source, mediaId);
      const cached = revalidatedEtag(req.headers['if-none-match'], mediaId, width);
      if (cached !== undefined) {
        setCacheHeaders(res, cached);
        res.status(HttpStatus.NOT_MODIFIED).end();
        return;
      }
      media = await this.service.getMedia(source, mediaId, requestIdFromHeaders(req), width);
    } catch (err) {
      throw mapMediaError(err);
    }
    res.setHeader('Content-Type', media.contentType);
    // The agent's ETag, not the bare mediaId: it decides whether we got the
    // original or a thumbnail, and both share the id. Reusing the id would let
    // a cache answer a request for the full image with a 256 px render.
    setCacheHeaders(res, media.etag);
    res.status(HttpStatus.OK).send(media.buffer);
  }
}

/** Headers a 200 and its 304 share (RFC 9110 §15.4.5). */
function setCacheHeaders(res: Response, etag: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // private: the response depends on the caller's roles, so no shared cache
  // may keep it. no-cache: revalidate on every use, so a revoked source
  // turns into a 403 on the next page view.
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('ETag', etag);
}

function isAgentSource(value: string): value is AgentSource {
  return (AGENT_SOURCES as readonly string[]).includes(value);
}

function errorBody(statusCode: number, code: ApiErrorCode, message: string): ApiErrorBody {
  return { statusCode, code, message };
}

/**
 * Map service/client errors to HTTP exceptions. Centralized so the handler
 * above stays readable.
 */
function mapMediaError(err: unknown): HttpException {
  if (err instanceof MediaValidationError) {
    return new BadRequestException(errorBody(400, 'media_invalid_request', err.message));
  }
  if (err instanceof MediaNotFoundError) {
    return new NotFoundException(errorBody(404, 'media_not_found', 'Media not found.'));
  }
  if (err instanceof MediaUpstreamUnreachableError) {
    return new BadGatewayException(
      errorBody(502, 'media_source_unavailable', 'The media source is temporarily unreachable.'),
    );
  }
  if (err instanceof MediaUpstreamRejectedError) {
    return new BadGatewayException(errorBody(502, 'media_source_rejected', err.message));
  }
  if (err instanceof HttpException) return err;
  return new HttpException(
    err instanceof Error ? err.message : 'unknown error',
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}
