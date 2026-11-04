/**
 * Runtime environment for Polder web, shared by every build configuration
 * (angular.json has no file replacements).
 *
 * apiBaseUrl is derived from window.location at runtime:
 *   - page on the default port (for example https://polder.example.test,
 *     behind a reverse proxy): the gateway lives on the same origin under
 *     /api, so apiBaseUrl is the page origin.
 *   - page on an explicit port (dev: http://127.0.0.1:4200): the gateway
 *     listens on :3000 of the host the page was loaded from, with the same
 *     scheme as the page.
 * Falls back to http://127.0.0.1:3000 (the gateway's default) in
 * non-browser contexts.
 */

export interface Environment {
  production: boolean;
  apiBaseUrl: string;
}

/** The parts of `window.location` the API base URL depends on. */
export type PageLocation = Pick<Location, 'protocol' | 'hostname' | 'port' | 'origin'>;

export function deriveApiBaseUrl(location: PageLocation | undefined): string {
  if (!location) {
    return 'http://127.0.0.1:3000';
  }
  const { protocol, hostname, port, origin } = location;
  // No port means the default one, i.e. behind the reverse proxy: one origin.
  if (port === '' && (protocol === 'https:' || protocol === 'http:')) {
    return origin;
  }
  // Dev: the gateway on :3000 of the same host, with the page's scheme.
  return `${protocol}//${hostname}:3000`;
}

function pageLocation(): PageLocation | undefined {
  if (typeof window === 'undefined' || !window.location) {
    return undefined;
  }
  return window.location;
}

export const environment: Environment = {
  production: false,
  apiBaseUrl: deriveApiBaseUrl(pageLocation()),
};
