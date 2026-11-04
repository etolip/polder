/**
 * Route markers of roles and permissions, enforced by the FeatureGuard:
 *
 *   - `@RequireFeature('documents')` — the user's effective access must have
 *     that feature on;
 *   - `@RequireSource('jira')` — the source must be granted.
 *
 * Each decorator also attaches the FeatureGuard, so one line per controller
 * or handler is enough. Markers on class and handler add up. Checks that
 * depend on the body (the sources of a question) belong in the controller
 * instead, via AccessPolicyService.
 */

import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import type { AccessFeature, AgentSource } from '@polder-ai/shared-types';

import { FeatureGuard, REQUIRE_FEATURE_KEY, REQUIRE_SOURCE_KEY } from './feature.guard';

export const RequireFeature = (...features: AccessFeature[]): MethodDecorator & ClassDecorator =>
  applyDecorators(SetMetadata(REQUIRE_FEATURE_KEY, features), UseGuards(FeatureGuard));

export const RequireSource = (...sources: AgentSource[]): MethodDecorator & ClassDecorator =>
  applyDecorators(SetMetadata(REQUIRE_SOURCE_KEY, sources), UseGuards(FeatureGuard));
