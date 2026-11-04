/**
 * FeatureGuard — enforces `@RequireFeature(...)` / `@RequireSource(...)` on
 * routes whose check does not depend on the request body, such as documents.
 *
 * Applied by those decorators themselves, so it is controller-scoped and
 * runs after the global AuthGuard: `req.session` is set by then. With
 * access.enabled false forRequest() returns the legacy full access and the
 * guard lets everything through. A denial is a 403 AccessDeniedBody.
 */

import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AccessFeature, AgentSource } from '@polder-ai/shared-types';

import { AccessPolicyService } from './access-policy.service';

export const REQUIRE_FEATURE_KEY = 'access:require-feature';
export const REQUIRE_SOURCE_KEY = 'access:require-source';

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policy: AccessPolicyService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    // Merged: a class-level and a method-level marker both apply.
    const features =
      this.reflector.getAllAndMerge<AccessFeature[]>(REQUIRE_FEATURE_KEY, targets) ?? [];
    const sources = this.reflector.getAllAndMerge<AgentSource[]>(REQUIRE_SOURCE_KEY, targets) ?? [];
    if (features.length === 0 && sources.length === 0) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const access = await this.policy.forRequest(req);
    for (const feature of features) this.policy.assertFeature(access, feature, req);
    for (const source of sources) this.policy.assertSource(access, source, req);
    return true;
  }
}
