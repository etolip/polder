/**
 * Identity controller: exposes GET /api/whoami so the web app can learn the
 * current user id on bootstrap. The middleware has already minted/applied
 * the cookie and set `req.userId`; here we just echo it back.
 *
 * `newIdentity: true` is set when this is the first request from the
 * browser (no cookie and no usable header). The flag lets the web app know
 * it should start with an empty thread list instead of expecting to find
 * existing threads.
 */

import { Controller, Get, Req, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { WhoAmIResponse } from '@polder-ai/shared-types';

import { Public } from '../auth/public.decorator';

import { CurrentUser } from './current-user.decorator';

@SkipThrottle()
@Controller('api')
export class IdentityController {
  // Public so the UUID-cookie bootstrap call works even when AuthGuard is
  // applied globally: the web app calls whoami before, and independent of,
  // the sign-in.
  @Public()
  @Get('whoami')
  whoami(
    @CurrentUser() userId: string,
    @Req() _req: Request,
    @Res({ passthrough: true }) res: Response,
  ): WhoAmIResponse {
    const newIdentity = res.locals['newIdentity'] === true;
    return { userId, newIdentity };
  }
}
