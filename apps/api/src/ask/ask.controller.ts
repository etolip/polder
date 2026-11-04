/**
 * Ask controller — exposes POST /api/ask.
 *
 * Validation is performed manually via parseAskRequest so we don't pull
 * an extra runtime dependency in just for one DTO. The throttler applies
 * through ThrottlerModule.forRootAsync at the AppModule level.
 *
 * Roles and permissions: the user
 * needs `localChat`, and the question fans out only to granted sources —
 * omitted `sources` means every granted source, an explicit one that is not
 * granted is a 403 AccessDeniedBody. Checked here, before AskService creates
 * a thread or stores the question; the resolved list is passed on
 * explicitly. With access.enabled false the policy grants everything, so
 * the checks are no-ops.
 */

import { BadRequestException, Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AskResponse } from '@polder-ai/shared-types';

import { AccessPolicyService } from '../access/access-policy.service';
import { requestIdFromHeaders } from '../common/request-context';

import { AskRequestValidationError, invalidRequestBody, parseAskRequest } from './ask.dto';
import { AskService } from './ask.service';

@Controller('api')
export class AskController {
  constructor(
    private readonly ask: AskService,
    private readonly policy: AccessPolicyService,
  ) {}

  @Post('ask')
  async post(@Body() body: unknown, @Req() req: Request): Promise<AskResponse> {
    const access = await this.policy.forRequest(req);
    this.policy.assertFeature(access, 'localChat', req);

    let parsed;
    try {
      parsed = parseAskRequest(body);
    } catch (err) {
      if (err instanceof AskRequestValidationError) {
        throw new BadRequestException(invalidRequestBody(err));
      }
      throw err;
    }
    const sources = this.policy.resolveSources(access, parsed.sources, req);

    const requestId = requestIdFromHeaders(req);
    const userId = (req as Request & { userId?: string }).userId;
    return this.ask.ask({ ...parsed, sources }, requestId, { userId });
  }
}
