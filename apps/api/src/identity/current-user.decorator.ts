/**
 * `@CurrentUser()` parameter decorator: pulls the userId set by
 * IdentityMiddleware off the express Request. Throws if absent so missing
 * middleware-wiring fails loudly rather than silently passing `undefined`.
 */

import {
  ExecutionContext,
  createParamDecorator,
  InternalServerErrorException,
} from '@nestjs/common';
import type { Request } from 'express';

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<Request & { userId?: string }>();
  if (!req.userId) {
    throw new InternalServerErrorException(
      '@CurrentUser() used without IdentityMiddleware in the request pipeline',
    );
  }
  return req.userId;
});
