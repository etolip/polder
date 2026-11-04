"""Tests for the Confluence agent synthesizer backend selection.

Covers backend resolution and the _InferenceServerSynthesizer wrapper without making any
real HTTP call.
"""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from polder_agent_confluence.config import ResearchConfig
from polder_agent_confluence.rag.synthesize import (
    _InferenceServerSynthesizer,
    _resolve_backend,
)


def _cfg(**kwargs) -> ResearchConfig:
    base = {
        "qa_backend": "auto",
        "qa_inference_url": "",
        "qa_model_gguf_path": "",
    }
    base.update(kwargs)
    return ResearchConfig(**base)


def test_resolve_backend_picks_inference_server_when_url_set() -> None:
    cfg = _cfg(qa_inference_url="http://127.0.0.1:8005")
    assert _resolve_backend(cfg) == "inference_server"


def test_resolve_backend_respects_explicit_override() -> None:
    cfg = _cfg(qa_backend="transformers", qa_inference_url="http://127.0.0.1:8005")
    assert _resolve_backend(cfg) == "transformers"


def test_resolve_backend_falls_back_to_transformers_without_url_and_gguf() -> None:
    cfg = _cfg()  # neither URL nor GGUF path
    assert _resolve_backend(cfg) == "transformers"


def test_inference_server_synthesizer_uses_completion(monkeypatch: pytest.MonkeyPatch) -> None:
    cfg = _cfg(qa_inference_url="http://127.0.0.1:8005")
    synth = _InferenceServerSynthesizer(cfg)

    fake_client = MagicMock()
    fake_client.completion.return_value = "answer with a [1] citation"
    synth._client = fake_client

    out = synth.generate("PROMPT", max_new_tokens=200)
    assert out == "answer with a [1] citation"
    fake_client.completion.assert_called_once()
    args, kwargs = fake_client.completion.call_args
    assert args[0] == "PROMPT"
    assert kwargs["max_tokens"] == 200
    assert kwargs["stop"] == ["<|im_end|>", "</s>"]


def test_inference_server_synthesizer_swallows_http_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = _cfg(qa_inference_url="http://127.0.0.1:8005")
    synth = _InferenceServerSynthesizer(cfg)

    fake_client = MagicMock()
    fake_client.completion.side_effect = RuntimeError("upstream is down")
    synth._client = fake_client

    out = synth.generate("PROMPT", max_new_tokens=50)
    assert out == ""  # graceful degrade
