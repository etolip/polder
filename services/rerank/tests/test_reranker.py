"""Tests for the reranker module. They run without torch and without model downloads.

A stub cross-encoder stands in for the real model; it is shape-compatible with
``sentence_transformers.CrossEncoder.predict``.
"""

from __future__ import annotations

import os
import subprocess
import sys
import types
from typing import Any

import pytest

from polder_rerank import reranker as reranker_mod


class _StubCrossEncoder:
    """Returns canned scores in the same order as the input pairs."""

    def __init__(self, scores: list[float]) -> None:
        self._scores = list(scores)

    def predict(self, pairs: list[list[str]], **_: Any) -> list[float]:
        # One score per pair; pad with zeros if more pairs arrive than scores.
        out = list(self._scores[: len(pairs)])
        while len(out) < len(pairs):
            out.append(0.0)
        return out


def test_score_pairs_sorts_descending_by_score() -> None:
    model = _StubCrossEncoder([0.1, 0.9, 0.5])
    docs = [("a", "doc-a"), ("b", "doc-b"), ("c", "doc-c")]
    ranked = reranker_mod.score_pairs(model, "query", docs)
    assert [doc_id for doc_id, _ in ranked] == ["b", "c", "a"]
    assert ranked[0][1] == 0.9


def test_score_pairs_empty_documents_returns_empty_list() -> None:
    model = _StubCrossEncoder([])
    assert reranker_mod.score_pairs(model, "query", []) == []


def test_score_pairs_normalises_non_float_scores() -> None:
    class _BadCrossEncoder:
        def predict(self, pairs: list[list[str]], **_: Any) -> list[Any]:
            return ["not-a-number" for _ in pairs]

    model = _BadCrossEncoder()
    ranked = reranker_mod.score_pairs(model, "q", [("a", "x"), ("b", "y")])
    # Non-float scores collapse to -inf and ordering becomes input-stable.
    assert [doc_id for doc_id, _ in ranked] == ["a", "b"]


def test_score_pairs_passes_query_and_text_as_pair() -> None:
    captured: list[list[str]] = []

    class _SpyCrossEncoder:
        def predict(self, pairs: list[list[str]], **_: Any) -> list[float]:
            captured.extend(pairs)
            return [0.5 for _ in pairs]

    model = _SpyCrossEncoder()
    reranker_mod.score_pairs(model, "the query", [("a", "first text"), ("b", "second text")])
    assert captured == [["the query", "first text"], ["the query", "second text"]]


def test_resolve_num_threads_honours_explicit_value() -> None:
    assert reranker_mod.resolve_num_threads(3) == 3


def test_resolve_num_threads_auto_is_at_least_one() -> None:
    assert reranker_mod.resolve_num_threads(0) >= 1


@pytest.fixture
def private_environ(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """Replace ``os.environ`` with a copy so ``load_model`` cannot leak variables into the suite."""
    env = dict(os.environ)
    monkeypatch.setattr(os, "environ", env)
    return env


def test_model_loading_is_offline_unless_the_operator_allows_downloads(
    private_environ: dict[str, str],
) -> None:
    private_environ.pop("HF_HUB_OFFLINE", None)
    reranker_mod._prepare_environment()
    assert private_environ["HF_HUB_OFFLINE"] == "1"

    private_environ["HF_HUB_OFFLINE"] = "0"
    reranker_mod._prepare_environment()
    assert private_environ["HF_HUB_OFFLINE"] == "0"


def test_load_model_without_the_model_extra_raises_model_load_error(
    monkeypatch: pytest.MonkeyPatch, private_environ: dict[str, str]
) -> None:
    # A ``None`` entry in sys.modules makes ``import torch`` raise ImportError, whether or not
    # torch is installed in the test environment.
    monkeypatch.setitem(sys.modules, "torch", None)
    monkeypatch.setitem(sys.modules, "sentence_transformers", None)
    with pytest.raises(reranker_mod.ModelLoadError, match="model"):
        reranker_mod.load_model("example/any-model")


def test_service_imports_without_torch() -> None:
    code = (
        "import sys; sys.modules['torch'] = None; sys.modules['sentence_transformers'] = None; "
        "import polder_rerank.app, polder_rerank.cli, polder_rerank.reranker"
    )
    result = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=False
    )
    assert result.returncode == 0, result.stderr


def test_load_model_passes_the_pinned_revision(
    monkeypatch: pytest.MonkeyPatch, private_environ: dict[str, str]
) -> None:
    """Offline, only the pinned commit resolves in the cache; the service must ask for it."""
    seen: dict[str, object] = {}

    class FakeCrossEncoder:
        def __init__(self, name: str, **kwargs: object) -> None:
            seen.update(name=name, **kwargs)

    fake_torch = types.SimpleNamespace(set_num_threads=lambda n: None)
    fake_st = types.SimpleNamespace(CrossEncoder=FakeCrossEncoder)
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "sentence_transformers", fake_st)

    reranker_mod.load_model("example/any-model", max_length=128, revision="abc123")

    assert seen == {"name": "example/any-model", "max_length": 128, "revision": "abc123"}
