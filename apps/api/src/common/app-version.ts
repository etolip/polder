/**
 * The deployed API build version, read once from apps/api/package.json so
 * /healthz reports it without hardcoding a string.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readPackageVersion(): string {
  // From dist/common/ or src/common/ both candidates resolve to apps/api/package.json.
  const candidates = [
    resolve(__dirname, '..', '..', 'package.json'),
    resolve(__dirname, '..', '..', '..', 'package.json'),
  ];
  for (const c of candidates) {
    try {
      const raw = readFileSync(c, 'utf-8');
      const parsed = JSON.parse(raw) as { name?: string; version?: string };
      if (parsed.name === '@polder-ai/api' && typeof parsed.version === 'string') {
        return parsed.version;
      }
    } catch {
      // try next candidate
    }
  }
  return 'unknown';
}

export const API_VERSION = readPackageVersion();
