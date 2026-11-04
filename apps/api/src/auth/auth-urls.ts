/**
 * Pure derivation of the OIDC redirect URLs for the BFF auth flow.
 *
 * Kept out of AuthController so the host/port/scheme rules can be unit-tested
 * without an identity provider or Nest DI.
 */

export interface ResolvedAuthUrls {
  apiOrigin: string;
  feOrigin: string;
  redirectUri: string;
  postLoginRedirect: string;
  isHttps: boolean;
}

export interface AuthUrlInputs {
  /** `req.hostname`: host without port (honors X-Forwarded-Host behind a trusted proxy). */
  hostname: string | undefined;
  /** `req.secure`: true for a TLS connection (or X-Forwarded-Proto=https behind a trusted proxy). */
  secure: boolean;
  /** Raw X-Forwarded-Proto header value, if any. */
  forwardedProto: string | undefined;
  /** identity.keycloak.redirectUri: only its scheme is used, as a fallback. */
  configuredRedirectUri: string;
  apiPort: number;
  webPort: number;
  /** Normalized api.publicUrl (origin without trailing slash), when configured. */
  publicUrl?: string;
}

/**
 * Two modes:
 *
 *   - Public (reverse proxy): when `publicUrl` is set and the request's
 *     hostname equals its hostname (case-insensitive), web app and API share
 *     that single origin, so every URL is port-less and always https.
 *   - Direct (loopback or network host): hostname comes from the request, the
 *     API and web ports from the config. Scheme is `https` whenever the
 *     connection is TLS or X-Forwarded-Proto says so, and falls back to the
 *     configured redirectUri's scheme otherwise.
 */
export function resolveAuthUrls(inputs: AuthUrlInputs): ResolvedAuthUrls {
  const hostname = inputs.hostname || '127.0.0.1';

  if (inputs.publicUrl) {
    const publicHost = new URL(inputs.publicUrl).hostname;
    if (hostname.toLowerCase() === publicHost.toLowerCase()) {
      return {
        apiOrigin: inputs.publicUrl,
        feOrigin: inputs.publicUrl,
        redirectUri: `${inputs.publicUrl}/api/auth/callback`,
        postLoginRedirect: `${inputs.publicUrl}/`,
        isHttps: true,
      };
    }
  }

  const fwdProto = inputs.forwardedProto?.split(',')[0]?.trim();
  const isHttps =
    inputs.secure || fwdProto === 'https' || inputs.configuredRedirectUri.startsWith('https://');
  const scheme = isHttps ? 'https' : 'http';
  const apiOrigin = `${scheme}://${hostname}:${inputs.apiPort}`;
  const feOrigin = `${scheme}://${hostname}:${inputs.webPort}`;
  return {
    apiOrigin,
    feOrigin,
    redirectUri: `${apiOrigin}/api/auth/callback`,
    postLoginRedirect: `${feOrigin}/`,
    isHttps,
  };
}
