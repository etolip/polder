/**
 * @Public(): marker that exempts a route from the AuthGuard. Used on the
 * AuthController routes (login/callback/logout) and on /healthz.
 */

import { SetMetadata } from '@nestjs/common';

import { PUBLIC_ROUTE_KEY } from './auth.guard';

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_ROUTE_KEY, true);
