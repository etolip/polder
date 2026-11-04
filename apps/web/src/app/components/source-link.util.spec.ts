/** Unit tests for the source-link and media-url builders. */

import {
  filesystemHref,
  mediaThumbSrcset,
  resolveMediaThumbUrl,
  resolveMediaUrl,
} from './source-link.util';

describe('filesystemHref', () => {
  it('converts a drive path to the forward-slash form without file:///', () => {
    // A synthetic Windows drive path is what this function exists for.
    const path = 'X:\\share\\docs\\plan.pdf'; // hygiene: allow
    expect(filesystemHref(path, 'file:///X:/share/docs/plan.pdf')).toBe('X:/share/docs/plan.pdf');
  });

  it('falls back to the agent url for UNC paths', () => {
    expect(
      filesystemHref('\\\\fileserver\\share\\doc.pdf', 'file://fileserver/share/doc.pdf'),
    ).toBe('file://fileserver/share/doc.pdf');
  });

  it('falls back to the agent url when the path is empty or unrecognised', () => {
    expect(filesystemHref('', 'file:///X:/x.pdf')).toBe('file:///X:/x.pdf');
    expect(filesystemHref('relative/path.pdf', 'file:///X:/x.pdf')).toBe('file:///X:/x.pdf');
  });
});

describe('media thumbnail urls', () => {
  const URL = '/api/media/confluence/' + 'a'.repeat(64);

  it('asks the proxy for the downscaled variant, not the original', () => {
    // The tiles are ~96 px tall; serving the original means pushing several MB
    // across the LAN to paint one of them.
    expect(resolveMediaThumbUrl(URL)).toBe(`${resolveMediaUrl(URL)}?w=256`);
    expect(resolveMediaThumbUrl(URL, 512)).toBe(`${resolveMediaUrl(URL)}?w=512`);
  });

  it('appends to an existing query string instead of starting a second one', () => {
    const withQuery = `${URL}?v=2`;
    expect(resolveMediaThumbUrl(withQuery)).toBe(`${resolveMediaUrl(withQuery)}&w=256`);
  });

  it('offers a 2x variant through srcset', () => {
    expect(mediaThumbSrcset(URL)).toBe(
      `${resolveMediaThumbUrl(URL, 256)} 1x, ${resolveMediaThumbUrl(URL, 512)} 2x`,
    );
  });

  it('leaves an absolute url absolute', () => {
    const absolute = 'https://agent.example.test/media/abc';
    expect(resolveMediaThumbUrl(absolute)).toBe(`${absolute}?w=256`);
  });
});
