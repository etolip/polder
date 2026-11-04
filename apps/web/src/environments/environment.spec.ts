/**
 * Unit tests for the runtime API base URL.
 *
 * Behind the reverse proxy (page on the default port) the gateway shares the
 * page origin; in dev (page on :4200) it lives on :3000 of the same host.
 */

import { deriveApiBaseUrl, type PageLocation } from './environment';

function page(url: string): PageLocation {
  const { protocol, hostname, port, origin } = new URL(url);
  return { protocol, hostname, port, origin };
}

describe('deriveApiBaseUrl', () => {
  it('uses the page origin when the page is served on the default https port', () => {
    expect(deriveApiBaseUrl(page('https://polder.example.test/'))).toBe(
      'https://polder.example.test',
    );
  });

  it('treats an explicit :443 like the default port', () => {
    // URL normalises the default port away, as browsers do for location.port.
    expect(deriveApiBaseUrl(page('https://polder.example.test:443/chat'))).toBe(
      'https://polder.example.test',
    );
  });

  it('points at :3000 on the same host when the page has a port (dev)', () => {
    expect(deriveApiBaseUrl(page('https://192.0.2.10:4200/'))).toBe('https://192.0.2.10:3000');
    expect(deriveApiBaseUrl(page('http://127.0.0.1:4200/'))).toBe('http://127.0.0.1:3000');
  });

  it('falls back to the loopback gateway without a location', () => {
    expect(deriveApiBaseUrl(undefined)).toBe('http://127.0.0.1:3000');
  });

  it('does not treat a non-http page (about:blank) as same-origin', () => {
    const blank = { protocol: 'about:', hostname: '', port: '', origin: 'null' };
    expect(deriveApiBaseUrl(blank)).not.toBe('null');
  });
});
