/**
 * Unit tests for the truncateForLog/isDebugEnabled helpers and the redaction paths.
 *
 * Logging rule: INFO logs may not carry more than 80 chars of any free-text field (prompts,
 * snippet text, answers). This file pins the truncation contract so a regression is caught at
 * build time.
 */

import pino from 'pino';

import {
  LOG_REDACT_CENSOR,
  LOG_REDACT_PATHS,
  LOG_TRUNCATION_LIMIT,
  LOG_TRUNCATION_SUFFIX,
  isDebugEnabled,
  logLevelFromEnv,
  truncateForLog,
} from './log-redact';

describe('truncateForLog', () => {
  it('returns the input unchanged when below the limit', () => {
    expect(truncateForLog('hello world')).toBe('hello world');
  });

  it('truncates anything longer than 80 chars and appends ...', () => {
    const long = 'a'.repeat(200);
    const out = truncateForLog(long);
    expect(out.length).toBe(LOG_TRUNCATION_LIMIT + LOG_TRUNCATION_SUFFIX.length);
    expect(out.endsWith(LOG_TRUNCATION_SUFFIX)).toBe(true);
  });

  it('flattens newlines and trims surrounding whitespace', () => {
    expect(truncateForLog('  hello\n\tworld  ')).toBe('hello world');
  });

  it('handles undefined/null without throwing', () => {
    expect(truncateForLog(undefined)).toBe('');
    expect(truncateForLog(null)).toBe('');
  });

  it('respects a caller-provided limit', () => {
    expect(truncateForLog('abcdefghij', 4)).toBe('abcd...');
  });
});

describe('isDebugEnabled / logLevelFromEnv', () => {
  const ORIGINAL_LEVEL = process.env['POLDER_LOG_LEVEL'];
  const ORIGINAL_UNPREFIXED = process.env['LOG_LEVEL'];

  afterEach(() => {
    if (ORIGINAL_LEVEL === undefined) delete process.env['POLDER_LOG_LEVEL'];
    else process.env['POLDER_LOG_LEVEL'] = ORIGINAL_LEVEL;
    if (ORIGINAL_UNPREFIXED === undefined) delete process.env['LOG_LEVEL'];
    else process.env['LOG_LEVEL'] = ORIGINAL_UNPREFIXED;
  });

  it('returns false when POLDER_LOG_LEVEL is not set', () => {
    delete process.env['POLDER_LOG_LEVEL'];
    expect(isDebugEnabled()).toBe(false);
  });

  it.each(['debug', 'trace', ' DEBUG '])('returns true when POLDER_LOG_LEVEL=%p', (level) => {
    process.env['POLDER_LOG_LEVEL'] = level;
    expect(isDebugEnabled()).toBe(true);
  });

  it('ignores the unprefixed LOG_LEVEL: every variable carries the POLDER_ prefix', () => {
    delete process.env['POLDER_LOG_LEVEL'];
    process.env['LOG_LEVEL'] = 'trace';
    expect(isDebugEnabled()).toBe(false);
    expect(logLevelFromEnv()).toBeUndefined();
  });

  it('returns false for INFO/WARN levels', () => {
    process.env['POLDER_LOG_LEVEL'] = 'info';
    expect(isDebugEnabled()).toBe(false);
  });

  it('normalizes the level and treats an empty value as unset', () => {
    expect(logLevelFromEnv({ POLDER_LOG_LEVEL: ' Warn ' })).toBe('warn');
    expect(logLevelFromEnv({ POLDER_LOG_LEVEL: '' })).toBeUndefined();
  });
});

/**
 * These tests drive a REAL pino instance rather than asserting on
 * the contents of LOG_REDACT_PATHS. Asserting that the array "contains
 * req.headers.cookie" would stay green even if the paths were never wired into
 * the logger, which is exactly the regression worth catching: the leak is the
 * absence of the `redact` option, not the absence of the constant.
 */
describe('LOG_REDACT_PATHS wired into a real pino instance', () => {
  function capture(obj: Record<string, unknown>): string {
    const lines: string[] = [];
    const logger = pino(
      { redact: { paths: [...LOG_REDACT_PATHS], censor: LOG_REDACT_CENSOR } },
      {
        write: (chunk: string) => {
          lines.push(chunk);
        },
      },
    );
    logger.info(obj, 'request completed');
    return lines.join('\n');
  }

  it('keeps the polder_session JWT out of the request log line', () => {
    const out = capture({
      req: {
        method: 'POST',
        url: '/api/chat/stream',
        headers: {
          cookie: 'polder_session=eyJhbGciOiJIUzI1NiJ9.SUPERSECRETPAYLOAD.SIGVALUE; polder_uid=u-1',
          'user-agent': 'jest-agent',
        },
      },
    });
    expect(out).not.toContain('SUPERSECRETPAYLOAD');
    expect(out).not.toContain('polder_session=');
    expect(out).toContain(LOG_REDACT_CENSOR);
    // Redaction must not blind the log: non-secret fields still have to land.
    expect(out).toContain('/api/chat/stream');
    expect(out).toContain('jest-agent');
  });

  it('keeps the Set-Cookie session header out of the login response log line', () => {
    const out = capture({
      res: {
        statusCode: 302,
        headers: {
          'set-cookie': 'polder_session=eyJhbGciOi.MINTEDSESSION.SIG; HttpOnly; Secure',
          location: '/',
        },
      },
    });
    expect(out).not.toContain('MINTEDSESSION');
    expect(out).toContain(LOG_REDACT_CENSOR);
    expect(out).toContain('/');
  });

  it('keeps an Authorization bearer token out of the request log line', () => {
    const out = capture({
      req: { headers: { authorization: 'Bearer LEAKEDTOKEN' } },
    });
    expect(out).not.toContain('LEAKEDTOKEN');
    expect(out).toContain(LOG_REDACT_CENSOR);
  });

  it('keeps an API key carried on an HTTP client error out of the log line', () => {
    const out = capture({
      err: {
        name: 'AuthenticationError',
        message: 'invalid x-api-key',
        config: { headers: { 'x-api-key': 'PROVIDERKEY' } },
        request: { headers: { authorization: 'Bearer PROVIDERKEY2' } },
      },
    });
    expect(out).not.toContain('PROVIDERKEY');
    expect(out).not.toContain('PROVIDERKEY2');
    expect(out).toContain(LOG_REDACT_CENSOR);
  });
});
