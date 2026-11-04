/**
 * SlowRequestInterceptor unit tests.
 *
 * Covers:
 *   1. fast-path → no log emitted when duration < threshold;
 *   2. slow-path → exactly one INFO log with all required fields;
 *   3. error path → log still emitted (slow handlers that error are equally
 *      interesting for ops);
 *   4. agentLatencies bubble through from res.locals when present.
 */

import { ConfigService } from '@nestjs/config';
import type { CallHandler, ExecutionContext, LoggerService } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { Observable, lastValueFrom, of } from 'rxjs';

import { SLOW_REQUEST_LOG_MESSAGE, SlowRequestInterceptor } from './slow-request.interceptor';

interface MockReq {
  id?: string;
  userId?: string;
  method: string;
  url: string;
  originalUrl?: string;
}

interface MockRes {
  statusCode: number;
  locals?: { agentLatencies?: Record<string, number | null> };
}

function makeContext(req: MockReq, res: MockRes): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: <T = unknown>() => req as T,
      getResponse: <T = unknown>() => res as T,
      getNext: <T = unknown>() => undefined as T,
    }),
  } as unknown as ExecutionContext;
}

function makeCfg(thresholdMs: number): ConfigService {
  return {
    get: <T>(key: string): T | undefined =>
      (key === 'observability' ? { slowRequestThresholdMs: thresholdMs } : undefined) as
        T | undefined,
  } as ConfigService;
}

class CapturingLogger implements LoggerService {
  records: Array<{ level: string; payload: unknown; context?: string }> = [];
  log(message: unknown, context?: string): void {
    this.records.push({ level: 'log', payload: message, context });
  }
  error(message: unknown, _trace?: string, context?: string): void {
    this.records.push({ level: 'error', payload: message, context });
  }
  warn(message: unknown, context?: string): void {
    this.records.push({ level: 'warn', payload: message, context });
  }
  debug(message: unknown, context?: string): void {
    this.records.push({ level: 'debug', payload: message, context });
  }
  verbose(message: unknown, context?: string): void {
    this.records.push({ level: 'verbose', payload: message, context });
  }
}

describe('SlowRequestInterceptor', () => {
  let logs: CapturingLogger;

  beforeEach(() => {
    logs = new CapturingLogger();
    Logger.overrideLogger(logs);
  });

  afterEach(() => {
    // Restore Nest's default ConsoleLogger between tests.
    Logger.overrideLogger(false);
  });

  it('fast-path — does not log when duration is below threshold', async () => {
    const interceptor = new SlowRequestInterceptor(makeCfg(5000));
    const req: MockReq = { id: 'r-1', method: 'GET', url: '/api/whoami' };
    const res: MockRes = { statusCode: 200 };
    const ctx = makeContext(req, res);
    const handler: CallHandler = { handle: () => of('payload') };

    await lastValueFrom(interceptor.intercept(ctx, handler));

    expect(
      logs.records.find(
        (r) => r.payload && (r.payload as { msg?: string }).msg === SLOW_REQUEST_LOG_MESSAGE,
      ),
    ).toBeUndefined();
  });

  it('slow-path — emits one INFO log with full request fields', async () => {
    // Threshold 0 forces every request to be considered slow EXCEPT we'd
    // normally skip on 0 → use 1ms instead with an artificial wait.
    const interceptor = new SlowRequestInterceptor(makeCfg(1));
    const req: MockReq = {
      id: 'r-42',
      userId: 'u-7',
      method: 'POST',
      url: '/api/chat/stream',
      originalUrl: '/api/chat/stream?foo=bar',
    };
    const res: MockRes = {
      statusCode: 200,
      locals: { agentLatencies: { confluence: 1234, jira: 555, filesystem: null } },
    };
    const ctx = makeContext(req, res);
    const handler: CallHandler = {
      handle: () =>
        new Observable((sub) => {
          setTimeout(() => {
            sub.next('ok');
            sub.complete();
          }, 20);
        }),
    };

    await lastValueFrom(interceptor.intercept(ctx, handler));

    const slow = logs.records.find(
      (r) => r.payload && (r.payload as { msg?: string }).msg === SLOW_REQUEST_LOG_MESSAGE,
    );
    expect(slow).toBeDefined();
    const payload = slow!.payload as Record<string, unknown>;
    expect(payload['requestId']).toBe('r-42');
    expect(payload['userId']).toBe('u-7');
    expect(payload['method']).toBe('POST');
    expect(payload['url']).toBe('/api/chat/stream?foo=bar');
    expect(payload['statusCode']).toBe(200);
    expect(typeof payload['durationMs']).toBe('number');
    expect((payload['durationMs'] as number) >= 1).toBe(true);
    expect(payload['agentLatencies']).toEqual({ confluence: 1234, jira: 555, filesystem: null });
  });

  it('slow-path — also logs on handler error', async () => {
    const interceptor = new SlowRequestInterceptor(makeCfg(1));
    const req: MockReq = { id: 'r-err', method: 'GET', url: '/boom' };
    const res: MockRes = { statusCode: 500 };
    const ctx = makeContext(req, res);
    const handler: CallHandler = {
      handle: () =>
        new Observable((sub) => {
          setTimeout(() => sub.error(new Error('boom')), 20);
        }),
    };

    await expect(lastValueFrom(interceptor.intercept(ctx, handler))).rejects.toThrow('boom');

    const slow = logs.records.find(
      (r) => r.payload && (r.payload as { msg?: string }).msg === SLOW_REQUEST_LOG_MESSAGE,
    );
    expect(slow).toBeDefined();
  });

  it('threshold 0 disables the interceptor entirely', async () => {
    const interceptor = new SlowRequestInterceptor(makeCfg(0));
    const ctx = makeContext({ method: 'GET', url: '/x' }, { statusCode: 200 });
    const handler: CallHandler = { handle: () => of('x') };
    await lastValueFrom(interceptor.intercept(ctx, handler));
    expect(
      logs.records.find(
        (r) => r.payload && (r.payload as { msg?: string }).msg === SLOW_REQUEST_LOG_MESSAGE,
      ),
    ).toBeUndefined();
  });
});
