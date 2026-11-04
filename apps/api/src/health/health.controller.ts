/**
 * Health controller: GET /healthz returns a static healthy payload with the
 * service name and build version, so smoke tests, the supervisor and
 * monitoring can confirm the API is reachable. It never touches the agents.
 */

import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { HealthResponse } from '@polder-ai/shared-types';

import { Public } from '../auth/public.decorator';
import { API_VERSION } from '../common/app-version';

@SkipThrottle()
@Public()
@Controller()
export class HealthController {
  @Get('healthz')
  health(): HealthResponse {
    return {
      status: 'ok',
      service: 'polder-api',
      version: API_VERSION,
    };
  }
}
