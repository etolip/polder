/**
 * resolveAuthUrls test: pins the two URL modes of the BFF auth flow:
 *
 *   - a request for the api.publicUrl hostname (reverse proxy) gets port-less
 *     URLs on that one origin
 *   - every other host (loopback, network IP) keeps the :3000 / :4200 URLs
 */

import { resolveAuthUrls, type AuthUrlInputs } from './auth-urls';

const PUBLIC_URL = 'https://polder.example.test';

function inputs(patch: Partial<AuthUrlInputs>): AuthUrlInputs {
  return {
    hostname: '127.0.0.1',
    secure: true,
    forwardedProto: undefined,
    configuredRedirectUri: 'https://127.0.0.1:3000/api/auth/callback',
    apiPort: 3000,
    webPort: 4200,
    publicUrl: PUBLIC_URL,
    ...patch,
  };
}

describe('resolveAuthUrls', () => {
  it('returns port-less URLs on the public origin for the publicUrl host', () => {
    expect(resolveAuthUrls(inputs({ hostname: 'polder.example.test' }))).toEqual({
      apiOrigin: 'https://polder.example.test',
      feOrigin: 'https://polder.example.test',
      redirectUri: 'https://polder.example.test/api/auth/callback',
      postLoginRedirect: 'https://polder.example.test/',
      isHttps: true,
    });
  });

  it('matches the publicUrl hostname case-insensitively', () => {
    const urls = resolveAuthUrls(inputs({ hostname: 'Polder.Example.TEST' }));
    expect(urls.redirectUri).toBe('https://polder.example.test/api/auth/callback');
  });

  it('forces https on the public origin even when the connection looks plain', () => {
    const urls = resolveAuthUrls(
      inputs({
        hostname: 'polder.example.test',
        secure: false,
        configuredRedirectUri: 'http://127.0.0.1:3000/api/auth/callback',
      }),
    );
    expect(urls.isHttps).toBe(true);
    expect(urls.feOrigin).toBe('https://polder.example.test');
  });

  it('keeps the port-based URLs for a network host when publicUrl is configured', () => {
    expect(resolveAuthUrls(inputs({ hostname: '192.0.2.6' }))).toEqual({
      apiOrigin: 'https://192.0.2.6:3000',
      feOrigin: 'https://192.0.2.6:4200',
      redirectUri: 'https://192.0.2.6:3000/api/auth/callback',
      postLoginRedirect: 'https://192.0.2.6:4200/',
      isHttps: true,
    });
  });

  it('does not treat a sub-domain of the public host as the public host', () => {
    const urls = resolveAuthUrls(inputs({ hostname: 'evil.polder.example.test' }));
    expect(urls.apiOrigin).toBe('https://evil.polder.example.test:3000');
  });

  it('keeps the port-based URLs when no publicUrl is configured', () => {
    const urls = resolveAuthUrls(inputs({ hostname: 'polder.example.test', publicUrl: undefined }));
    expect(urls.apiOrigin).toBe('https://polder.example.test:3000');
    expect(urls.feOrigin).toBe('https://polder.example.test:4200');
    expect(urls.redirectUri).toBe('https://polder.example.test:3000/api/auth/callback');
  });

  it('falls back to 127.0.0.1 when the request has no hostname', () => {
    const urls = resolveAuthUrls(inputs({ hostname: undefined }));
    expect(urls.apiOrigin).toBe('https://127.0.0.1:3000');
  });

  describe('scheme in port-based mode', () => {
    const plain = {
      hostname: '127.0.0.1',
      secure: false,
      configuredRedirectUri: 'http://127.0.0.1:3000/api/auth/callback',
    };

    it('uses http for a plain connection with an http redirectUri', () => {
      const urls = resolveAuthUrls(inputs(plain));
      expect(urls.isHttps).toBe(false);
      expect(urls.apiOrigin).toBe('http://127.0.0.1:3000');
    });

    it('honors the first X-Forwarded-Proto value', () => {
      const urls = resolveAuthUrls(inputs({ ...plain, forwardedProto: 'https, http' }));
      expect(urls.isHttps).toBe(true);
      expect(urls.feOrigin).toBe('https://127.0.0.1:4200');
    });

    it('falls back to the configured redirectUri scheme', () => {
      const urls = resolveAuthUrls(
        inputs({ ...plain, configuredRedirectUri: 'https://127.0.0.1:3000/api/auth/callback' }),
      );
      expect(urls.isHttps).toBe(true);
    });
  });
});
