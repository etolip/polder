"""Tests for polder_sdk.imageguard.

Agents' media-harvest filters rely on these verdicts, so the tests pin them.

Every fixture is synthesised in-test -- no real image or data directory is
read. The oversized cases are produced by LOWERING the threshold rather than by
generating a 50 MP image, which keeps the suite fast.
"""

import io

import pytest

from polder_sdk.imageguard import (
    MAX_PIXELS_DEFAULT,
    REASON_MAX_PIXELS,
    REASON_UNDECODABLE,
    is_vector,
    probe_pixels,
)


def _png(width: int, height: int) -> bytes:
    """A minimal solid-colour PNG of the requested size."""
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (200, 30, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_normal_image_is_accepted_with_its_dimensions() -> None:
    result = probe_pixels(_png(320, 240))

    assert result.accepted
    assert result.reason == ""
    assert (result.width, result.height) == (320, 240)
    assert result.pixels == 320 * 240


def test_image_above_the_ceiling_is_refused_but_still_measured() -> None:
    # The dimensions are what makes the WARNING line actionable, so a
    # max_pixels verdict must keep reporting them.
    result = probe_pixels(_png(320, 240), max_pixels=1000)

    assert not result.accepted
    assert result.reason == REASON_MAX_PIXELS
    assert (result.width, result.height) == (320, 240)
    assert "320x240" in result.describe()


def test_ceiling_is_inclusive() -> None:
    """Exactly at the ceiling is allowed; one pixel over is not."""
    data = _png(100, 100)

    assert probe_pixels(data, max_pixels=10_000).accepted
    assert probe_pixels(data, max_pixels=9_999).reason == REASON_MAX_PIXELS


def test_zero_disables_the_ceiling() -> None:
    assert probe_pixels(_png(320, 240), max_pixels=0).accepted


def test_garbage_is_undecodable_not_oversized() -> None:
    """A truncated or foreign stream gets its own reason.

    Callers fail closed on this, so it must never be confused with a size
    verdict -- that distinction is the whole point of the counter.
    """
    result = probe_pixels(b"this is not an image at all")

    assert result.reason == REASON_UNDECODABLE
    assert (result.width, result.height) == (None, None)
    assert result.pixels == 0
    assert result.describe() == "?"


def test_pillow_bomb_error_counts_as_max_pixels(monkeypatch) -> None:
    """Above twice MAX_IMAGE_PIXELS Pillow raises; that is a size verdict.

    Before this guard the exception landed in the callers' blanket except,
    dimensions came back None, and the min_dimensions filter was skipped -- so
    the most dangerous images were the ones that got through.
    """
    from PIL import Image

    data = _png(64, 64)  # 4096 pixels
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)  # 2x100 < 4096

    result = probe_pixels(data, max_pixels=0)

    assert result.reason == REASON_MAX_PIXELS
    assert (result.width, result.height) == (None, None)


def test_pillow_bomb_warning_counts_as_max_pixels(monkeypatch) -> None:
    """Between MAX_IMAGE_PIXELS and twice that, Pillow only warns.

    Ordinary code ignores a warning, so without promoting it to an error the
    image would sail through.
    """
    from PIL import Image

    data = _png(64, 64)  # 4096 pixels
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 3000)  # 3000 < 4096 <= 6000

    result = probe_pixels(data, max_pixels=0)

    assert result.reason == REASON_MAX_PIXELS


def test_bomb_filter_does_not_leak_into_the_caller(monkeypatch) -> None:
    """The warnings filter is scoped; it must not turn later warnings into errors."""
    import warnings

    from PIL import Image

    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)
    probe_pixels(_png(64, 64), max_pixels=0)

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        warnings.warn("harmless", Image.DecompressionBombWarning, stacklevel=1)
    assert len(caught) == 1


def test_probe_accepts_a_path(tmp_path) -> None:
    image = tmp_path / "shot.png"
    image.write_bytes(_png(200, 150))

    result = probe_pixels(path=image)

    assert result.accepted
    assert (result.width, result.height) == (200, 150)


def test_probe_needs_exactly_one_source(tmp_path) -> None:
    with pytest.raises(ValueError, match="exactly one"):
        probe_pixels()
    with pytest.raises(ValueError, match="exactly one"):
        probe_pixels(_png(10, 10), path=tmp_path / "x.png")


def test_missing_file_is_undecodable(tmp_path) -> None:
    assert probe_pixels(path=tmp_path / "nope.png").reason == REASON_UNDECODABLE


@pytest.mark.parametrize(
    ("ext", "expected"),
    [
        ("svg", True),
        (".SVG", True),
        ("png", False),
        ("jpg", False),
        ("", False),
    ],
)
def test_is_vector(ext: str, expected: bool) -> None:
    assert is_vector(ext) is expected


def test_default_ceiling_clears_real_documentation() -> None:
    """A 600 dpi A4 scan (~35 MP) must not trip the default."""
    assert MAX_PIXELS_DEFAULT > 35_000_000
