/**
 * Helpers for composing AbortSignals.
 *
 * Node 22 ships `AbortSignal.any` natively; we wrap it with a small helper
 * that gracefully no-ops when the optional upstream signal is undefined,
 * which is the common case for the synchronous /api/ask flow.
 */

export function combineSignals(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const real = signals.filter((s): s is AbortSignal => s !== undefined);
  if (real.length === 1) return real[0];
  // AbortSignal.any was added in Node 20.3 / Node 22 LTS.
  return AbortSignal.any(real);
}
