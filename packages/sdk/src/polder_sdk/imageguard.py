"""Pixel-level guard that sits in front of every full image decode.

Byte size is a poor proxy for what an image costs to decode. A flat-colour PNG
of 10000x7000 compresses to a few MB but expands to ~200 MB as RGB, and an OCR
path that converts to RGBA, composites onto a white background and converts
back holds three full buffers, so the peak is a multiple again. A byte limit
such as ``media.max_bytes`` never governed that: it decides whether an image is
stored and shown, while OCR can run off the attachment size and extension
alone. Parsers already reason this way for XML (an XML DOM runs ~10x the byte
size, times the number of parse workers -- a host memory event rather than one
failed file); for images the factor is 30-100x.

Pillow has its own bomb check (``Image.MAX_IMAGE_PIXELS``, 89.5 MP), but it is
not enough on its own. Between the limit and twice the limit it only emits a
*warning*, which ordinary code ignores; above twice the limit it raises, and
that exception tends to land in a caller's blanket ``except``, where "no
dimensions" means "skip the dimension filter" -- so the pathological images are
exactly the ones that slip through. Both tiers become an explicit verdict
here, and a bomb counts as ``max_pixels`` rather than ``undecodable``: it is a
pixel-count rejection, and filing it under decode failures makes operator
counters unreadable.

``Image.open`` parses the header only and decodes no pixel data, so probing is
cheap enough to sit in front of every decode.

The threshold itself belongs in configuration (``media.max_pixels``) and is
passed in by the caller.
"""

from __future__ import annotations

import io
import warnings
from dataclasses import dataclass
from pathlib import Path

# Default ceiling in pixels. Genuine content can be large: flat technical
# drawings of about 7000x10000 (~70 MP) are only ~1 MB each as PNG -- exactly
# the case this guard exists for -- so a lower ceiling would refuse real images.
# At 80 MP an RGB buffer is ~240 MB; with 8 parse workers the pool tops out near
# 1.9 GB. It also sits just under Pillow's own MAX_IMAGE_PIXELS (89.5 MP), which
# means our counted and logged verdict fires first instead of a Pillow warning
# ordinary code ignores. 0 disables the check entirely.
MAX_PIXELS_DEFAULT: int = 80_000_000

# Formats without raster dimensions. Pillow cannot open these, which is not a
# decode failure and must not be treated as one; they also never reach a raster
# decode further downstream.
VECTOR_EXTENSIONS: frozenset[str] = frozenset({"svg"})

# Drop reasons. They are plain strings so a verdict can be used directly as a
# key in a caller's drop counters.
REASON_MAX_PIXELS = "max_pixels"
REASON_UNDECODABLE = "undecodable"


@dataclass(frozen=True)
class ProbeResult:
    """Verdict of one probe: dimensions plus the reason it was refused (if any)."""

    width: int | None
    height: int | None
    reason: str = ""

    @property
    def accepted(self) -> bool:
        """True when the image may be decoded."""
        return not self.reason

    @property
    def pixels(self) -> int:
        """Pixel count, or 0 when the dimensions are unknown."""
        if self.width is None or self.height is None:
            return 0
        return self.width * self.height

    def describe(self) -> str:
        """Short 'WxH (N.N MP)' for a log line; '?' when unknown."""
        if self.width is None or self.height is None:
            return "?"
        return f"{self.width}x{self.height} ({self.pixels / 1_000_000:.1f} MP)"


def is_vector(ext: str) -> bool:
    """True for extensions that legitimately have no raster dimensions."""
    return ext.lower().lstrip(".") in VECTOR_EXTENSIONS


def probe_pixels(
    data: bytes | None = None,
    *,
    path: str | Path | None = None,
    max_pixels: int = MAX_PIXELS_DEFAULT,
) -> ProbeResult:
    """Read an image header and decide whether decoding it is affordable.

    Exactly one of ``data`` or ``path`` must be given. Decodes no pixel data.

    Args:
        data: raw image bytes.
        path: path to an image file.
        max_pixels: ceiling in pixels; 0 disables the ceiling (Pillow's own
            bomb check still applies).

    Returns:
        A ProbeResult. ``reason`` is empty when the image is safe to decode,
        ``max_pixels`` when it is too large (including a Pillow bomb verdict,
        where the dimensions come back as None), and ``undecodable`` when the
        header could not be read at all -- callers must FAIL CLOSED on that for
        raster formats instead of skipping their dimension filters.
    """
    source: io.BytesIO | str | Path
    if data is not None and path is None:
        source = io.BytesIO(data)
    elif path is not None and data is None:
        source = path
    else:
        raise ValueError("probe_pixels takes exactly one of data or path")

    try:
        from PIL import Image  # lazy: keeps the import cost off cold paths
    except ImportError:
        # No Pillow means no way to judge; refusing is the safe answer.
        return ProbeResult(None, None, REASON_UNDECODABLE)

    try:
        with warnings.catch_warnings():
            # Pillow only WARNS between MAX_IMAGE_PIXELS and twice that value.
            # Promoting it to an exception puts both bomb tiers on the same path.
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(source) as im:
                width, height = int(im.width), int(im.height)
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        return ProbeResult(None, None, REASON_MAX_PIXELS)
    except Exception:
        return ProbeResult(None, None, REASON_UNDECODABLE)

    if max_pixels and width * height > max_pixels:
        return ProbeResult(width, height, REASON_MAX_PIXELS)
    return ProbeResult(width, height)
