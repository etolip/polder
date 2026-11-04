/**
 * Identity module: exports the cookie/UUID middleware and the /api/whoami
 * controller. The middleware is applied globally in AppModule via
 * `consumer.apply(IdentityMiddleware).forRoutes('*')`, so this module is
 * mostly a controller host and DI surface for the middleware itself.
 */

import { Module } from '@nestjs/common';

import { IdentityController } from './identity.controller';
import { IdentityMiddleware } from './identity.middleware';
import { HttpsEnforceMiddleware } from './https-enforce.middleware';

@Module({
  controllers: [IdentityController],
  providers: [IdentityMiddleware, HttpsEnforceMiddleware],
  exports: [IdentityMiddleware, HttpsEnforceMiddleware],
})
export class IdentityModule {}
