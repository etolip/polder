/**
 * Helpers for the document-tools flow. The wire types (DocumentTool and the
 * result payloads) live in `@polder-ai/shared-types`.
 */

export type { DocumentTool } from '@polder-ai/shared-types';

const REGIONAL_INDICATOR_A = 0x1f1e6;

/** Flag emoji for an ISO 3166-1 alpha-2 code; '' for anything else. */
export function iso2ToFlag(code: string): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) {
    return '';
  }
  return String.fromCodePoint(
    ...[...upper].map((ch) => REGIONAL_INDICATOR_A + ch.charCodeAt(0) - 65),
  );
}

/**
 * Country name of an ISO 3166-1 alpha-2 code in `locale` (for example "de"
 * becomes "Germany" in `en` and "Duitsland" in `nl`), via the browser's own
 * `Intl.DisplayNames`. Falls back to the code itself.
 */
export function iso2ToLabel(code: string, locale: string): string {
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) {
    return code;
  }
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(upper) ?? upper;
  } catch {
    return upper;
  }
}

/** Human-readable size: "512 B", "2.0 kB", "3.4 MB". */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} kB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
