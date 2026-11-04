/**
 * Capabilities module — single controller, no providers of its own. The
 * AccessPolicyService it reads comes from the global AccessModule.
 */

import { Module } from '@nestjs/common';

import { CapabilitiesController } from './capabilities.controller';

@Module({
  controllers: [CapabilitiesController],
})
export class CapabilitiesModule {}
