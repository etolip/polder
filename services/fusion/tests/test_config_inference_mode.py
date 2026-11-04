"""Tests for ``FusionSettings.inference_mode`` (``fusion.inference_mode``).

The service uses ``/v1/chat/completions`` by default; ``completion`` (raw ``/v1/completions``)
stays available as a fallback, so the switch must be explicit, overridable, and fail fast on a
typo.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from polder_fusion.config import FusionSettings


def test_chat_is_the_default() -> None:
    assert FusionSettings().inference_mode == "chat"


def test_env_var_selects_the_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("POLDER_FUSION_INFERENCE_MODE", "completion")
    assert FusionSettings().inference_mode == "completion"


def test_unknown_mode_fails_at_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    """A typo must stop the service, not silently pick a transport."""
    monkeypatch.setenv("POLDER_FUSION_INFERENCE_MODE", "raw")
    with pytest.raises(ValidationError):
        FusionSettings()
