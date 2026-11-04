/**
 * Request and actor shapes of the access module.
 */

import type { Request } from 'express';
import type { EffectiveAccess } from '@polder-ai/shared-types';

import type { SessionPayload } from '../auth/session.types';
import { requestIdFromHeaders } from '../common/request-context';

/**
 * The express request as the access module reads it: `session` and `userId`
 * are set by the global AuthGuard, `access` memoizes
 * AccessPolicyService.forRequest() for the rest of the request.
 */
export type AccessRequest = Request & {
  session?: SessionPayload;
  userId?: string;
  access?: EffectiveAccess;
};

/** Who made a policy change, as the audit log records it. */
export interface AccessActor {
  /** OIDC `sub`, or 'system'. */
  sub: string;
  /** preferred_username; '' when unknown. */
  name: string;
  /** X-Request-ID of the admin request; '' outside a request. */
  requestId: string;
}

/** The actor of the boot-time seed. */
export const SYSTEM_ACTOR: Readonly<AccessActor> = Object.freeze({
  sub: 'system',
  name: '',
  requestId: '',
});

/** The actor of an admin request, from its session (behind AuthGuard + RoleGuard). */
export function accessActorFrom(req: Request): AccessActor {
  const r = req as AccessRequest;
  return {
    sub: r.session?.sub ?? r.userId ?? 'anonymous',
    name: r.session?.username ?? '',
    requestId: requestIdFromHeaders(req),
  };
}
