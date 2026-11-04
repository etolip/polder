"""Tests for the app: /healthz and /rerank with a stubbed model loader."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

import polder_rerank.app as rerank_app


class _StubModel:
    """Predictable scores so we can assert the ranked order."""

    def __init__(self, scores_by_id: dict[str, float]) -> None:
        self._scores = scores_by_id

    def predict(self, pairs: list[list[str]], **_: Any) -> list[float]:
        # Scores are keyed by document text, so the order of the pairs does not matter.
        return [self._scores.get(text, 0.0) for _query, text in pairs]


@pytest.fixture
def client_with_model(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    scores = {"text-a": 0.2, "text-b": 0.9, "text-c": 0.5}
    stub = _StubModel(scores)

    def _fake_load(*_args: Any, **_kwargs: Any) -> Any:
        return stub

    monkeypatch.setattr(rerank_app.reranker_mod, "load_model", _fake_load)
    with TestClient(rerank_app.app) as client:
        yield client


@pytest.fixture
def client_without_model(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    def _raise(*_args: Any, **_kwargs: Any) -> Any:
        raise rerank_app.reranker_mod.ModelLoadError("model load failed in test")

    monkeypatch.setattr(rerank_app.reranker_mod, "load_model", _raise)
    with TestClient(rerank_app.app) as client:
        yield client


def _payload(query: str = "what is the policy?") -> dict[str, Any]:
    return {
        "query": query,
        "documents": [
            {"id": "a", "text": "text-a"},
            {"id": "b", "text": "text-b"},
            {"id": "c", "text": "text-c"},
        ],
    }


def test_healthz_reports_model_loaded(client_with_model: TestClient) -> None:
    resp = client_with_model.get("/healthz")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["service"] == "polder-rerank"
    assert body["modelLoaded"] is True


def test_healthz_reports_degraded_without_model(client_without_model: TestClient) -> None:
    resp = client_without_model.get("/healthz")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "degraded"
    assert body["modelLoaded"] is False


def test_rerank_returns_top_k_sorted_desc(client_with_model: TestClient) -> None:
    resp = client_with_model.post("/rerank", json=_payload())
    assert resp.status_code == 200
    body = resp.json()
    # The default top_k_after_rerank is 5; with 3 documents all of them come back.
    assert [d["id"] for d in body["ranked"]] == ["b", "c", "a"]
    assert body["ranked"][0]["score"] == pytest.approx(0.9)


def test_rerank_honours_topk_override(client_with_model: TestClient) -> None:
    payload = _payload()
    payload["topK"] = 2
    resp = client_with_model.post("/rerank", json=payload)
    assert resp.status_code == 200
    ranked = resp.json()["ranked"]
    assert len(ranked) == 2
    assert [d["id"] for d in ranked] == ["b", "c"]


def test_rerank_ignores_non_positive_topk(client_with_model: TestClient) -> None:
    payload = _payload()
    payload["topK"] = 0
    resp = client_with_model.post("/rerank", json=payload)
    assert resp.status_code == 200
    assert len(resp.json()["ranked"]) == 3


def test_rerank_empty_documents_returns_empty_list(client_with_model: TestClient) -> None:
    resp = client_with_model.post("/rerank", json={"query": "q", "documents": []})
    assert resp.status_code == 200
    assert resp.json() == {"ranked": []}


def test_rerank_503_when_model_missing(client_without_model: TestClient) -> None:
    resp = client_without_model.post("/rerank", json=_payload())
    assert resp.status_code == 503
    assert "model load failed" in resp.json()["detail"]


def test_rerank_validation_error_on_missing_query(client_with_model: TestClient) -> None:
    resp = client_with_model.post("/rerank", json={"documents": []})
    assert resp.status_code == 422
