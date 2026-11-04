/**
 * PDF magic-bytes sniff. RFC 8118 §8 — every PDF must begin with `%PDF-`
 * (0x25 0x50 0x44 0x46 0x2D) on the first 5 bytes. The MIME header alone
 * is trivially spoofable by the client, so we always cross-check the
 * leading bytes before forwarding the upload to the document-tools service.
 *
 * The check is intentionally narrow: we do NOT try to parse the version
 * tag or the trailer. Spotting the prefix is enough to reject obvious
 * MIME-mismatch attacks (PNG-bytes posted as application/pdf, etc.);
 * deeper structural validation is the service's responsibility.
 */

const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

export function isPdfMagic(buf: Buffer): boolean {
  if (!buf || buf.length < PDF_MAGIC.length) {
    return false;
  }
  return buf.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC);
}
