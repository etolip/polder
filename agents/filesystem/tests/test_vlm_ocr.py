"""Hybrid OCR tests: VLM second pass decision logic + fingerprint stability.

The VLM client is always faked — no Ollama, no network. The crucial guarantee
under test: with ``vlm_enabled: false`` (the default) the OCR fingerprint is
byte-identical to the pre-VLM one, so merely shipping this feature invalidates
zero cached OCR results.
"""

import pytest
from polder_agent_filesystem.config import OcrConfig
from polder_agent_filesystem.processor import ocr as ocr_module
from polder_agent_filesystem.processor import parser_registry
from polder_agent_filesystem.processor.ocr import (
    get_vlm_client,
    hybrid_image_bytes_to_text,
    ocr_params_fingerprint,
    reset_ocr_engine,
)
from polder_agent_filesystem.storage.models import MediaCounters

from polder_sdk.mediastore import MediaStore
from polder_sdk.vlm_ocr import VlmOcrError

MEDIA_ID = "a" * 64

# The exact fingerprints produced BEFORE the VLM seam existed. If either
# assertion below starts failing, a change is invalidating the whole OCR
# cache — which a configuration with the VLM off must never do.
LEGACY_FINGERPRINT = "tesseract|eng|--oem 1 --psm 3"
LEGACY_FINGERPRINT_DPI = "tesseract|eng|--oem 1 --psm 3|dpi=300"


class FakeEngine:
    """Tesseract stand-in returning a fixed text."""

    def __init__(self, text: str) -> None:
        self.text = text
        self.calls = 0

    def available(self) -> bool:
        return True

    def image_bytes_to_text(self, data: bytes) -> str:
        self.calls += 1
        return self.text


class FakeVlm:
    """VLM client stand-in; optionally raises VlmOcrError."""

    def __init__(
        self, text: str = "VLM reads: emergency stop procedure", error: Exception | None = None
    ) -> None:
        self.text = text
        self.error = error
        self.calls = 0

    def extract(self, data: bytes, ext: str = "") -> str:
        self.calls += 1
        if self.error is not None:
            raise self.error
        return self.text


@pytest.fixture(autouse=True)
def clean_engine_cache():
    reset_ocr_engine()
    yield
    reset_ocr_engine()


def _cfg(**overrides) -> OcrConfig:
    # Languages are pinned so the expected fingerprints do not move with the
    # shipped default.
    return OcrConfig(enabled=True, **{"languages": ["eng"], **overrides})


# --- Fingerprint stability (the no-bump guarantee) ---------------------------


def test_fingerprint_with_vlm_disabled_is_byte_identical_to_legacy() -> None:
    assert ocr_params_fingerprint(_cfg()) == LEGACY_FINGERPRINT


def test_fingerprint_with_dpi_and_vlm_disabled_is_byte_identical() -> None:
    assert ocr_params_fingerprint(_cfg(), dpi=300) == LEGACY_FINGERPRINT_DPI


def test_disabled_vlm_settings_do_not_leak_into_the_fingerprint() -> None:
    cfg = _cfg(vlm_model="qwen3-vl:30b", vlm_min_tesseract_chars=99)
    assert ocr_params_fingerprint(cfg) == LEGACY_FINGERPRINT


def test_fingerprint_with_vlm_enabled_appends_model_and_threshold() -> None:
    cfg = _cfg(vlm_enabled=True)
    assert ocr_params_fingerprint(cfg) == LEGACY_FINGERPRINT + "|vlm|qwen3-vl:8b|32"


def test_fingerprint_with_vlm_enabled_and_dpi_keeps_both() -> None:
    cfg = _cfg(vlm_enabled=True, vlm_model="qwen3-vl:30b")
    assert ocr_params_fingerprint(cfg, dpi=300) == LEGACY_FINGERPRINT_DPI + "|vlm|qwen3-vl:30b|32"


# --- Hybrid decision logic ---------------------------------------------------


def test_sufficient_tesseract_text_never_calls_the_vlm() -> None:
    engine = FakeEngine("Plenty of text from tesseract, well above the threshold.")
    vlm = FakeVlm()
    text, cache_ok = hybrid_image_bytes_to_text(
        engine, _cfg(vlm_enabled=True), b"png", "png", client=vlm
    )
    assert text == engine.text
    assert cache_ok is True
    assert vlm.calls == 0


def test_short_tesseract_text_is_replaced_by_the_vlm_result() -> None:
    engine = FakeEngine("almost nothing")
    vlm = FakeVlm()
    text, cache_ok = hybrid_image_bytes_to_text(
        engine, _cfg(vlm_enabled=True), b"png", "png", client=vlm
    )
    assert text == vlm.text
    assert cache_ok is True
    assert vlm.calls == 1


def test_vlm_failure_keeps_tesseract_text_and_flags_uncacheable() -> None:
    engine = FakeEngine("almost nothing")
    vlm = FakeVlm(error=VlmOcrError("ollama is down"))
    text, cache_ok = hybrid_image_bytes_to_text(
        engine, _cfg(vlm_enabled=True), b"png", "png", client=vlm
    )
    assert text == "almost nothing"
    assert cache_ok is False


def test_vlm_disabled_ignores_even_an_injected_client() -> None:
    engine = FakeEngine("")
    vlm = FakeVlm()
    text, cache_ok = hybrid_image_bytes_to_text(engine, _cfg(), b"png", "png", client=vlm)
    assert text == ""
    assert cache_ok is True
    assert vlm.calls == 0


def test_get_vlm_client_returns_none_while_disabled() -> None:
    assert get_vlm_client(_cfg()) is None


def test_get_vlm_client_builds_a_configured_client_once() -> None:
    cfg = _cfg(
        vlm_enabled=True,
        vlm_host="http://localhost:11434",
        vlm_model="qwen3-vl:30b",
        vlm_timeout_s=42,
    )
    client = get_vlm_client(cfg)
    assert client is not None
    assert client.model == "qwen3-vl:30b"
    assert client.timeout_s == 42.0
    assert get_vlm_client(cfg) is client  # cached, not rebuilt


# --- Cache interaction through the harvest path ------------------------------


def _harvest(tmp_path, engine, cfg, monkeypatch, vlm) -> tuple[str, MediaStore]:
    """Run _ocr_harvested_image once against a real (temp) MediaStore."""
    monkeypatch.setattr(ocr_module, "get_vlm_client", lambda c: vlm)
    store = MediaStore(tmp_path / "media")
    counters = MediaCounters()
    text = parser_registry._ocr_harvested_image(
        engine, store, MEDIA_ID, b"synthetic", ocr_params_fingerprint(cfg), counters, cfg, "png"
    )
    return text, store


def test_vlm_success_is_cached_in_the_sidecar(tmp_path, monkeypatch) -> None:
    cfg = _cfg(vlm_enabled=True)
    vlm = FakeVlm()
    text, store = _harvest(tmp_path, FakeEngine("x"), cfg, monkeypatch, vlm)
    assert text == vlm.text
    assert store.get_ocr(MEDIA_ID, params=ocr_params_fingerprint(cfg)) == vlm.text


def test_vlm_failure_is_not_cached(tmp_path, monkeypatch) -> None:
    """The next run must retry the VLM, so the poor result may not be pinned."""
    cfg = _cfg(vlm_enabled=True)
    vlm = FakeVlm(error=VlmOcrError("ollama is down"))
    text, store = _harvest(tmp_path, FakeEngine("x"), cfg, monkeypatch, vlm)
    assert text == "x"
    assert store.get_ocr(MEDIA_ID, params=ocr_params_fingerprint(cfg)) is None


def test_enabling_vlm_misses_the_old_cache_entry(tmp_path, monkeypatch) -> None:
    """Old tesseract-only cache entries are stale once the VLM pass is on."""
    plain = _cfg()
    store = MediaStore(tmp_path / "media")
    store.put_ocr(MEDIA_ID, "old tesseract text", params=ocr_params_fingerprint(plain))

    enabled = _cfg(vlm_enabled=True)
    assert store.get_ocr(MEDIA_ID, params=ocr_params_fingerprint(enabled)) is None
    assert store.get_ocr(MEDIA_ID, params=ocr_params_fingerprint(plain)) == "old tesseract text"


def _real_png(width: int, height: int) -> bytes:
    """A decodable PNG — the pixel guard reads a real header, unlike b"png"."""
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (10, 60, 120)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_an_oversized_image_reaches_neither_tesseract_nor_the_vlm() -> None:
    """The pixel guard has to sit in front of BOTH engines.

    An empty Tesseract result is exactly what triggers the second pass, so a
    guard that only skipped Tesseract would hand the very bytes it just
    refused straight to the VLM — base64-encoded, at that.
    """
    engine = FakeEngine("never called")
    vlm = FakeVlm()

    text, cache_ok = hybrid_image_bytes_to_text(
        engine, _cfg(vlm_enabled=True), _real_png(64, 64), "png", client=vlm, max_pixels=1000
    )

    assert text == ""
    # Deterministic for these exact bytes, so pinning "" is correct and saves
    # the next run the same probe.
    assert cache_ok is True
    assert engine.calls == 0
    assert vlm.calls == 0


def test_an_image_within_the_ceiling_is_untouched_by_the_guard() -> None:
    engine = FakeEngine("Plenty of text from tesseract for this threshold.")
    vlm = FakeVlm()

    text, cache_ok = hybrid_image_bytes_to_text(
        engine, _cfg(vlm_enabled=True), _real_png(64, 64), "png", client=vlm, max_pixels=50_000
    )

    assert text == engine.text
    assert cache_ok is True
    assert engine.calls == 1
    assert vlm.calls == 0
