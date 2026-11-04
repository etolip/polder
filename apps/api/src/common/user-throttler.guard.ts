/**
 * UserThrottlerGuard: extends the default ThrottlerGuard so the rate-limit
 * bucket is keyed off the `req.userId` set by IdentityMiddleware (or the
 * AuthGuard) rather than the source IP.
 *
 * Falls back to the IP when no userId is present (e.g. before middleware on
 * exempt routes). Routes opt out with @SkipThrottle(), as /healthz and
 * /api/whoami do.
 *
 * Config comes from `rateLimit.{ttl,limit}`, wired in the AppModule via
 * ThrottlerModule.forRootAsync. The 429 keeps the throttler's Retry-After
 * header and carries `code: 'rate_limited'` (RateLimitedBody in shared-types) for the web app.
 */

import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { RATE_LIMITED_CODE, type RateLimitedBody } from '@polder-ai/shared-types';
import type { Request } from 'express';

export type { RateLimitedBody } from '@polder-ai/shared-types';

@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  // Throttler v6 calls getTracker(req) per request to compute the bucket key.
  // We prefer userId (set by IdentityMiddleware) and fall back to the IP.
  // Marked async to satisfy the ThrottlerGuard signature in v6.
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const r = req as unknown as Request & { userId?: string };
    if (typeof r.userId === 'string' && r.userId.length > 0) {
      return `uid:${r.userId}`;
    }
    return `ip:${r.ip ?? 'unknown'}`;
  }

  // The throttler has already set Retry-After when it calls this.
  protected override throwThrottlingException(): Promise<void> {
    const body: RateLimitedBody = {
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many requests; try again later',
      code: RATE_LIMITED_CODE,
    };
    return Promise.reject(new HttpException(body, HttpStatus.TOO_MANY_REQUESTS));
  }
}
