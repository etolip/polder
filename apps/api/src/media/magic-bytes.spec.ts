/**
 * Unit tests for the media module's image magic-bytes sniff.
 */

import {
  isGifMagic,
  isJpegMagic,
  isPngMagic,
  isWebpMagic,
  matchesImageMagicBytes,
} from './magic-bytes';

const PNG_PREFIX = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_PREFIX = Buffer.from([0xff, 0xd8, 0xff]);
const GIF89A_PREFIX = Buffer.from('GIF89a', 'ascii');
const GIF87A_PREFIX = Buffer.from('GIF87a', 'ascii');

function webpBuffer(): Buffer {
  const riff = Buffer.from('RIFF', 'ascii');
  const size = Buffer.from([0x00, 0x00, 0x00, 0x00]);
  const webp = Buffer.from('WEBP', 'ascii');
  return Buffer.concat([riff, size, webp, Buffer.alloc(4)]);
}

describe('isPngMagic / isJpegMagic / isGifMagic / isWebpMagic', () => {
  it('recognizes correct prefixes', () => {
    expect(isPngMagic(PNG_PREFIX)).toBe(true);
    expect(isJpegMagic(JPEG_PREFIX)).toBe(true);
    expect(isGifMagic(GIF89A_PREFIX)).toBe(true);
    expect(isGifMagic(GIF87A_PREFIX)).toBe(true);
    expect(isWebpMagic(webpBuffer())).toBe(true);
  });

  it('rejects short/empty/mismatched buffers', () => {
    expect(isPngMagic(Buffer.alloc(0))).toBe(false);
    expect(isPngMagic(JPEG_PREFIX)).toBe(false);
    expect(isJpegMagic(PNG_PREFIX)).toBe(false);
    expect(isGifMagic(Buffer.from('GIF88a', 'ascii'))).toBe(false);
    expect(isWebpMagic(Buffer.from('RIFFxxxxAVI ', 'ascii'))).toBe(false);
  });
});

describe('matchesImageMagicBytes', () => {
  it('matches raster types against their claimed Content-Type', () => {
    expect(matchesImageMagicBytes(PNG_PREFIX, 'image/png')).toBe(true);
    expect(matchesImageMagicBytes(JPEG_PREFIX, 'image/jpeg')).toBe(true);
    expect(matchesImageMagicBytes(GIF89A_PREFIX, 'image/gif')).toBe(true);
    expect(matchesImageMagicBytes(webpBuffer(), 'image/webp')).toBe(true);
    // Content-Type parameters (charset etc.) are stripped before matching.
    expect(matchesImageMagicBytes(PNG_PREFIX, 'image/png; charset=binary')).toBe(true);
  });

  it('rejects a MIME/bytes mismatch (spoofed Content-Type)', () => {
    expect(matchesImageMagicBytes(PNG_PREFIX, 'image/jpeg')).toBe(false);
    expect(matchesImageMagicBytes(JPEG_PREFIX, 'image/png')).toBe(false);
  });

  it('allows SVG purely on Content-Type — it has no magic bytes', () => {
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf-8');
    expect(matchesImageMagicBytes(svgBytes, 'image/svg+xml')).toBe(true);
  });

  it('fails closed on unknown/unsupported image subtypes', () => {
    expect(matchesImageMagicBytes(Buffer.alloc(20), 'image/avif')).toBe(false);
    expect(matchesImageMagicBytes(Buffer.alloc(20), 'application/octet-stream')).toBe(false);
  });
});
