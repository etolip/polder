/**
 * Log redaction helpers.
 *
 * Hard rules:
 *   - INFO logs MUST NOT contain full prompt content, snippet text, or
 *     assistant answers. Truncate to 80 chars + ellipsis.
 *   - DEBUG logs MAY include longer excerpts for troubleshooting; enable via
 *     POLDER_LOG_LEVEL=debug, never as a default.
 *   - Never log snippet or answer cleartext. Use `truncateForLog` for any
 *     free-text field that reaches a Logger.log/info/warn call site.
 */

export const LOG_TRUNCATION_LIMIT = 80;
export const LOG_TRUNCATION_SUFFIX = '...';

/**
 * Returns a single-line, length-capped version of the value safe to embed in
 * an INFO log line. Newlines collapse to a single space.
 */
export function truncateForLog(
  value: string | undefined | null,
  limit: number = LOG_TRUNCATION_LIMIT,
): string {
  if (value === undefined || value === null) return '';
  const flat = String(value).replace(/\s+/g, ' ').trim();
  if (flat.length <= limit) return flat;
  return flat.slice(0, limit) + LOG_TRUNCATION_SUFFIX;
}

/**
 * `redact` paths for the pino HTTP logger.
 *
 * pino-http's default `req`/`res` serializers emit the FULL header bag. That
 * puts the `cookie` header, which carries the `polder_session` BFF JWT, in
 * cleartext on every request log line, and `set-cookie` does the same on the
 * login response. Anyone who can read the log stream can replay a session for
 * the rest of its `keycloak.sessionMaxAgeMs` lifetime, which makes the log an
 * impersonation primitive.
 *
 * An HTTP client error may carry the outbound request config along with its
 * `x-api-key` / `authorization` header (e.g. an agent's API key), so those
 * paths are covered too.
 *
 * NOTE: `redact` only reaches structured object paths. A secret interpolated
 * into a message STRING is invisible to it, so never interpolate one.
 */
export const LOG_REDACT_CENSOR = '[redacted]';

export const LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'err.config.headers',
  'err.request.headers',
];

/** POLDER_LOG_LEVEL, lower-cased; undefined when unset or empty. It wins over api.logLevel. */
export function logLevelFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const raw = (env['POLDER_LOG_LEVEL'] ?? '').trim().toLowerCase();
  return raw.length > 0 ? raw : undefined;
}

/** True when DEBUG logging is enabled via POLDER_LOG_LEVEL. */
export function isDebugEnabled(): boolean {
  const level = logLevelFromEnv();
  return level === 'debug' || level === 'trace';
}
