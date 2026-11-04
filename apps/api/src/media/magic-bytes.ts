/**
 * Magic-bytes sniff for image responses proxied from an agent's
 * `GET /media/{mediaId}` endpoint. The upstream Content-Type header is
 * not sufficient proof of content on its own, so the leading bytes are
 * cross-checked against the claimed MIME type — the same defense-in-depth
 * pattern as documents/magic-bytes.ts (PDF).
 *
 * SVG is the one allow-listed type with no binary signature: it is plain
 * XML text. It is accepted purely on a literal `image/svg+xml` Content-Type.
 * Any deeper sanitization (e.g. stripping embedded `<script>`) is left to
 * the web app's render path.
 */

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const GIF87A_MAGIC = Buffer.from('GIF87a', 'ascii');
const GIF89A_MAGIC = Buffer.from('GIF89a', 'ascii');

export function isPngMagic(buf: Buffer): boolean {
  return buf.length >= PNG_MAGIC.length && buf.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}

export function isJpegMagic(buf: Buffer): boolean {
  return buf.length >= JPEG_MAGIC.length && buf.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC);
}

export function isGifMagic(buf: Buffer): boolean {
  if (buf.length < 6) return false;
  const head = buf.subarray(0, 6);
  return head.equals(GIF87A_MAGIC) || head.equals(GIF89A_MAGIC);
}

export function isWebpMagic(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/**
 * Cross-check `buf`'s leading bytes against `contentType` (parameters such
 * as `; charset=...` are ignored). SVG has no magic bytes and is allowed
 * through purely on Content-Type — see module docstring. Any other/unknown
 * image subtype (e.g. `image/avif`) fails closed: the caller should reject
 * rather than guess.
 */
export function matchesImageMagicBytes(buf: Buffer, contentType: string): boolean {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  switch (mime) {
    case 'image/png':
      return isPngMagic(buf);
    case 'image/jpeg':
    case 'image/jpg':
      return isJpegMagic(buf);
    case 'image/gif':
      return isGifMagic(buf);
    case 'image/webp':
      return isWebpMagic(buf);
    case 'image/svg+xml':
      return true;
    default:
      return false;
  }
}
