"""Tests for polder_sdk.imageguard."""

from __future__ import annotations

import io
from pathlib import Path

import pytest

from polder_sdk.imageguard import (
    REASON_MAX_PIXELS,
    REASON_UNDECODABLE,
    ProbeResult,
    is_vector,
    probe_pixels,
)

Image = pytest.importorskip("PIL.Image")


def png_bytes(width: int, height: int) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_accepts_small_image_from_bytes() -> None:
    result = probe_pixels(png_bytes(40, 30))
    assert result == ProbeResult(40, 30)
    assert result.accepted
    assert result.pixels == 1200
    assert result.describe() == "40x30 (0.0 MP)"


def test_accepts_image_from_path(tmp_path: Path) -> None:
    path = tmp_path / "img.png"
    path.write_bytes(png_bytes(8, 8))
    assert probe_pixels(path=path).accepted


def test_refuses_image_above_ceiling() -> None:
    result = probe_pixels(png_bytes(100, 100), max_pixels=9_999)
    assert result == ProbeResult(100, 100, REASON_MAX_PIXELS)
    assert not result.accepted


def test_zero_ceiling_disables_own_limit() -> None:
    assert probe_pixels(png_bytes(100, 100), max_pixels=0).accepted


def test_undecodable_input_fails_closed() -> None:
    result = probe_pixels(b"definitely not an image")
    assert result.reason == REASON_UNDECODABLE
    assert result.pixels == 0
    assert result.describe() == "?"


def test_pillow_bomb_verdict_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)
    result = probe_pixels(png_bytes(20, 20), max_pixels=0)
    assert result == ProbeResult(None, None, REASON_MAX_PIXELS)


@pytest.mark.parametrize("kwargs", [{}, {"data": b"x", "path": "x.png"}])
def test_requires_exactly_one_source(kwargs: dict[str, object]) -> None:
    with pytest.raises(ValueError, match="exactly one"):
        probe_pixels(**kwargs)  # type: ignore[arg-type]


@pytest.mark.parametrize(("ext", "expected"), [("svg", True), (".SVG", True), ("png", False)])
def test_is_vector(ext: str, expected: bool) -> None:
    assert is_vector(ext) is expected
