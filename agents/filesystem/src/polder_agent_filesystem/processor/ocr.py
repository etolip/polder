"""Offline OCR fallback (Tesseract via pytesseract) for image-only documents.

Invoked by parser_registry only when the normal extraction chain produced no
text: scanned PDFs, vector-only PDFs (text converted to curves), and docx/xlsx
files whose content is embedded screenshots. Engine availability is probed
once per process and cached; a missing Tesseract binary logs a single warning
and disables OCR for the run instead of failing the pipeline.

Install (operator, one-time): install the Tesseract binary with your platform's
package manager, then add the traineddata files for every language listed in
``parsers.ocr.languages`` (https://github.com/tesseract-ocr/tessdata_fast, or
tessdata_best for higher accuracy). If the binary is not on PATH, point
``parsers.ocr.tesseract_path`` at it.
"""

import io
import logging
import threading

from polder_agent_filesystem.config import OcrConfig
from polder_sdk.imageguard import MAX_PIXELS_DEFAULT, REASON_MAX_PIXELS, probe_pixels
from polder_sdk.vlm_ocr import VlmOcrClient, VlmOcrError

logger = logging.getLogger("filesystem.ocr")

# Tesseract flags used for every image. A named constant because it is part of
# the OCR cache fingerprint below: changing the flags here has to invalidate
# cached text, not silently keep serving output produced with the old ones.
TESSERACT_CONFIG = "--oem 1 --psm 3"

_engine: "TesseractOcr | _NullOcr | None" = None
_engine_lock = threading.Lock()

_vlm_client: VlmOcrClient | None = None
_vlm_client_lock = threading.Lock()


def ocr_params_fingerprint(config: OcrConfig, dpi: int | None = None) -> str:
    """Opaque fingerprint of the settings that decide an OCR result.

    Handed to ``MediaStore.get_ocr``/``put_ocr``: cached text whose fingerprint
    differs from the current one counts as absent, so editing
    ``parsers.ocr.languages`` in config.yaml actually takes effect instead of
    being masked by the cache forever.

    ``dpi`` belongs in the fingerprint only when the caller RENDERS the image
    itself (PDF pages). OCR over already-stored image bytes is
    resolution-independent, and folding dpi in there would throw the whole
    cache away every time an unrelated render setting is tuned.

    The VLM second pass joins the fingerprint ONLY while it is enabled: text
    produced by (or vetted against) the vision model is not interchangeable
    with plain Tesseract output, but with ``vlm_enabled: false`` the
    fingerprint stays byte-identical to what it was before the VLM existed —
    flipping the flag is what invalidates the cache, merely shipping the
    feature must not.
    """
    parts = [config.engine, "+".join(config.languages), TESSERACT_CONFIG]
    if dpi is not None:
        parts.append(f"dpi={dpi}")
    if getattr(config, "vlm_enabled", False):
        parts.append(f"vlm|{config.vlm_model}|{config.vlm_min_tesseract_chars}")
    return "|".join(parts)


class TesseractOcr:
    """Thin pytesseract wrapper with cached availability probing."""

    def __init__(self, config: OcrConfig):
        self.config = config
        self._available: bool | None = None

    def available(self) -> bool:
        """Probe the Tesseract binary once; warn (not fail) when missing."""
        if self._available is None:
            try:
                import pytesseract

                if self.config.tesseract_path:
                    pytesseract.pytesseract.tesseract_cmd = self.config.tesseract_path
                version = pytesseract.get_tesseract_version()
                logger.info(
                    "OCR engine ready: tesseract %s (languages: %s)",
                    version,
                    "+".join(self.config.languages),
                )
                self._available = True
            except Exception as e:
                logger.warning(
                    "OCR enabled but Tesseract is not available (%s). Skipping OCR "
                    "this run. Install Tesseract plus the traineddata files for the "
                    "configured languages, or set parsers.ocr.tesseract_path in "
                    "config.yaml.",
                    e,
                )
                self._available = False
        return self._available

    def image_to_text(self, image) -> str:
        """OCR one PIL image; returns '' on any per-image failure."""
        import os

        import pytesseract

        # Keep the tesseract subprocess single-threaded: with parallel parse
        # workers, per-process OpenMP threading only oversubscribes the CPU.
        # Scoped set/restore — a LASTING os.environ mutation leaks into later
        # child processes (the embed rebuild subprocess), where OMP_THREAD_LIMIT
        # overrides OMP_NUM_THREADS and caps torch to one thread (OMP warning
        # #96). A pre-existing user value still wins.
        had_limit = "OMP_THREAD_LIMIT" in os.environ
        if not had_limit:
            os.environ["OMP_THREAD_LIMIT"] = "1"
        try:
            text = pytesseract.image_to_string(
                image,
                lang="+".join(self.config.languages),
                config=TESSERACT_CONFIG,
                timeout=self.config.timeout_s,
            )
        except Exception as e:
            logger.debug("OCR failed on image: %s", e)
            return ""
        finally:
            if not had_limit:
                os.environ.pop("OMP_THREAD_LIMIT", None)
        return text.strip()

    def image_bytes_to_text(self, data: bytes) -> str:
        """OCR raw image bytes (png/jpg/...); returns '' when unreadable.

        The pixel guard sits in hybrid_image_bytes_to_text, the only caller —
        keeping it out of this signature leaves the duck-typed engine contract
        (get_ocr_engine may return any object with these two methods) intact.
        """
        from PIL import Image

        try:
            with Image.open(io.BytesIO(data)) as img:
                return self.image_to_text(img)
        except Exception as e:
            logger.debug("Cannot open embedded image for OCR: %s", e)
            return ""


class _NullOcr:
    """Placeholder for unsupported engine names — never available."""

    def available(self) -> bool:
        return False


def get_ocr_engine(config: OcrConfig):
    """Return the process-wide OCR engine, or None when OCR is disabled."""
    global _engine
    if not config.enabled:
        return None
    with _engine_lock:
        if _engine is None:
            if config.engine == "tesseract":
                _engine = TesseractOcr(config)
            else:
                logger.warning("Unsupported OCR engine '%s' — OCR disabled", config.engine)
                _engine = _NullOcr()
    return _engine


def get_vlm_client(config: OcrConfig) -> VlmOcrClient | None:
    """Process-wide VLM client for the second pass, or None when disabled.

    The client itself is a stateless stdlib-HTTP wrapper
    (``polder_sdk.vlm_ocr``), cached here only to keep the construction out of
    the per-image hot path. No availability probing: a dead Ollama endpoint
    surfaces as a VlmOcrError per image, which the hybrid pass degrades to a
    WARNING.
    """
    global _vlm_client
    if not getattr(config, "vlm_enabled", False):
        return None
    with _vlm_client_lock:
        if _vlm_client is None:
            _vlm_client = VlmOcrClient(
                host=config.vlm_host,
                model=config.vlm_model,
                timeout_s=config.vlm_timeout_s,
                description_language=config.vlm_description_language,
            )
    return _vlm_client


def _too_many_pixels(data: bytes, max_pixels: int | None) -> bool:
    """True when decoding these bytes would cost more memory than we allow.

    Matters most on the OCR-only fallback for containers without a text layer:
    those bytes come straight out of the zip and never passed ``_accept_image``,
    so nothing else stands between a 100 MP page scan and a pytesseract call
    that materialises it in memory.

    Only the oversized verdict from ``polder_sdk.imageguard`` is acted on; an
    undecodable one falls through to the decode, which fails on the same bytes
    and already yields "". None means the shared default ceiling.
    """
    ceiling = MAX_PIXELS_DEFAULT if max_pixels is None else max_pixels
    probe = probe_pixels(data, max_pixels=ceiling)
    if probe.reason != REASON_MAX_PIXELS:
        return False
    logger.warning("OCR skipped: too many pixels | bytes=%d | dims=%s", len(data), probe.describe())
    return True


def hybrid_image_bytes_to_text(
    engine,
    config: OcrConfig | None,
    data: bytes,
    ext: str = "png",
    client=None,
    max_pixels: int | None = None,
) -> tuple[str, bool]:
    """Tesseract first, optional VLM second pass where Tesseract fails.

    The second pass runs only when the VLM is enabled AND the stripped
    Tesseract result is shorter than ``vlm_min_tesseract_chars`` — the cheap
    engine keeps handling the bulk of the corpus, the expensive model only
    sees the images Tesseract could not read.

    Returns:
        ``(text, cache_ok)``. ``cache_ok`` is False only when the VLM pass
        was needed but failed: the Tesseract text is still returned so the
        marker keeps whatever was readable, but callers must NOT cache it —
        caching would pin the poor result under the vlm-enabled fingerprint
        and the second pass would never be retried (same rule as "a failed
        OCR run is never cached").

    The pixel guard runs HERE rather than only inside the engine, because a
    refusal must also skip the VLM: an empty Tesseract result is exactly what
    triggers the second pass, which would then base64-encode the very bytes we
    just declared too large.
    """
    if _too_many_pixels(data, max_pixels):
        # cache_ok stays True: the verdict is a property of these exact bytes,
        # so pinning the empty result saves the next run the same probe.
        return "", True

    text = engine.image_bytes_to_text(data)
    if config is None or not getattr(config, "vlm_enabled", False):
        return text, True
    if len(text.strip()) >= config.vlm_min_tesseract_chars:
        return text, True
    client = client if client is not None else get_vlm_client(config)
    if client is None:
        return text, True
    try:
        vlm_text = client.extract(data, ext)
    except VlmOcrError as e:
        logger.warning(
            "VLM second pass failed (%s) — keeping Tesseract result (%d chars), not caching",
            e,
            len(text.strip()),
        )
        return text, False
    logger.debug(
        "VLM second pass used: tesseract=%d chars, vlm=%d chars",
        len(text.strip()),
        len(vlm_text),
    )
    return vlm_text, True


def reset_ocr_engine() -> None:
    """Drop the cached engine and VLM client (test seam / config reload)."""
    global _engine, _vlm_client
    with _engine_lock:
        _engine = None
    with _vlm_client_lock:
        _vlm_client = None
