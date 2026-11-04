"""Unit tests for the shared embedding_client.

These tests never make a real HTTP call: the client accepts an injected
`opener` that stands in for urllib.request.urlopen.
"""

from __future__ import annotations

import io
import json
import urllib.error
from typing import Any

import pytest

from polder_sdk.embedding_client import (
    EmbeddingClient,
    EmbeddingServiceError,
    TokenWindowTruncator,
    _extract_vectors,
)


class _FakeResponse:
    """Minimal stand-in for the object urllib.request.urlopen returns."""

    def __init__(self, payload: Any, status: int = 200) -> None:
        self._raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode("utf-8")
        self.status = status

    def read(self) -> bytes:
        return self._raw

    def __enter__(self) -> _FakeResponse:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        return None


class _FakeOpener:
    """Records requests and plays back a scripted response (or exception)."""

    def __init__(self, response: Any = None, error: Exception | None = None) -> None:
        self.response = response
        self.error = error
        self.requests: list[Any] = []
        self.timeouts: list[float] = []

    def __call__(self, request: Any, timeout: float | None = None) -> Any:
        self.requests.append(request)
        self.timeouts.append(timeout)
        if self.error is not None:
            raise self.error
        return self.response


def _ok_payload(vectors: list[list[float]], *, shuffle: bool = False) -> dict:
    data = [{"index": i, "embedding": vec} for i, vec in enumerate(vectors)]
    if shuffle:
        data = list(reversed(data))
    return {"object": "list", "data": data, "model": "bge-m3"}


# --- encode -----------------------------------------------------------------


def test_encode_returns_vectors_in_input_order() -> None:
    opener = _FakeOpener(_FakeResponse(_ok_payload([[1.0, 0.0], [0.0, 1.0]], shuffle=True)))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    result = client.encode(["first", "second"])
    # The response `data` was reversed; index-based re-ordering must fix it.
    assert result == [[1.0, 0.0], [0.0, 1.0]]


def test_encode_posts_openai_payload_to_v1_embeddings() -> None:
    opener = _FakeOpener(_FakeResponse(_ok_payload([[0.5]])))
    client = EmbeddingClient("http://127.0.0.1:8010/", timeout_s=7.5, opener=opener)
    client.encode(["hello world"])
    req = opener.requests[0]
    assert req.full_url == "http://127.0.0.1:8010/v1/embeddings"
    assert req.get_method() == "POST"
    body = json.loads(req.data.decode("utf-8"))
    assert body["input"] == ["hello world"]
    assert "model" in body
    assert opener.timeouts[0] == 7.5


def test_encode_empty_input_short_circuits() -> None:
    opener = _FakeOpener(error=AssertionError("no HTTP call expected"))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    assert client.encode([]) == []
    assert opener.requests == []


def test_encode_maps_http_error_with_status() -> None:
    http_error = urllib.error.HTTPError(
        "http://127.0.0.1:8010/v1/embeddings",
        503,
        "busy",
        None,
        io.BytesIO(b"loading model"),
    )
    client = EmbeddingClient("http://127.0.0.1:8010", opener=_FakeOpener(error=http_error))
    with pytest.raises(EmbeddingServiceError) as exc_info:
        client.encode(["x"])
    assert exc_info.value.status == 503
    assert "loading model" in str(exc_info.value)


def test_encode_maps_connection_error() -> None:
    url_error = urllib.error.URLError(ConnectionRefusedError(10061, "refused"))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=_FakeOpener(error=url_error))
    with pytest.raises(EmbeddingServiceError) as exc_info:
        client.encode(["x"])
    assert exc_info.value.status is None


def test_encode_rejects_invalid_json() -> None:
    opener = _FakeOpener(_FakeResponse(b"not-json{{"))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    with pytest.raises(EmbeddingServiceError, match="invalid JSON"):
        client.encode(["x"])


def test_encode_rejects_count_mismatch() -> None:
    opener = _FakeOpener(_FakeResponse(_ok_payload([[1.0, 0.0]])))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    with pytest.raises(EmbeddingServiceError, match="count mismatch"):
        client.encode(["one", "two"])


# --- response parsing edge cases -------------------------------------------


def test_extract_vectors_rejects_missing_embedding() -> None:
    with pytest.raises(EmbeddingServiceError, match="non-empty"):
        _extract_vectors({"data": [{"index": 0}]}, expected=1)


def test_extract_vectors_rejects_duplicate_index() -> None:
    payload = {
        "data": [
            {"index": 0, "embedding": [1.0]},
            {"index": 0, "embedding": [2.0]},
        ]
    }
    with pytest.raises(EmbeddingServiceError, match="duplicate"):
        _extract_vectors(payload, expected=2)


def test_extract_vectors_rejects_out_of_range_index() -> None:
    payload = {"data": [{"index": 5, "embedding": [1.0]}]}
    with pytest.raises(EmbeddingServiceError, match="invalid index"):
        _extract_vectors(payload, expected=1)


def test_extract_vectors_coerces_to_float() -> None:
    payload = {"data": [{"index": 0, "embedding": [1, 2]}]}
    result = _extract_vectors(payload, expected=1)
    assert result == [[1.0, 2.0]]
    assert all(isinstance(v, float) for v in result[0])


# --- is_healthy -------------------------------------------------------------


def test_is_healthy_true_on_200() -> None:
    opener = _FakeOpener(_FakeResponse({"status": "ok"}, status=200))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    assert client.is_healthy() is True
    assert opener.requests[0].full_url == "http://127.0.0.1:8010/health"


def test_is_healthy_false_on_non_200() -> None:
    opener = _FakeOpener(_FakeResponse({"status": "loading"}, status=503))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    assert client.is_healthy() is False


def test_is_healthy_never_raises() -> None:
    opener = _FakeOpener(error=urllib.error.URLError("connection refused"))
    client = EmbeddingClient("http://127.0.0.1:8010", opener=opener)
    assert client.is_healthy() is False


# --- TokenWindowTruncator ---------------------------------------------------


class _WordTokenizer:
    """Whitespace tokenizer on the HuggingFace encode/decode signature.

    Ids 1 and 2 stand in for `<s>` and `</s>`; every distinct word gets the
    next free id. Enough to exercise the windowing logic without pulling
    transformers into the test suite.
    """

    BOS, EOS = 1, 2

    def __init__(self) -> None:
        self._vocab: list[str] = ["<pad>", "<s>", "</s>"]
        self._ids: dict[str, int] = {}

    def _id(self, word: str) -> int:
        if word not in self._ids:
            self._ids[word] = len(self._vocab)
            self._vocab.append(word)
        return self._ids[word]

    def encode(
        self,
        text: str,
        add_special_tokens: bool = True,
        truncation: bool = False,
        max_length: int | None = None,
    ) -> list[int]:
        ids = [self._id(word) for word in text.split()]
        if add_special_tokens:
            ids = [self.BOS, *ids, self.EOS]
        if truncation and max_length is not None and len(ids) > max_length:
            ids = ids[:max_length]
            if add_special_tokens:
                # HuggingFace keeps the closing special token on truncation.
                ids[-1] = self.EOS
        return ids

    def decode(self, ids: list[int], skip_special_tokens: bool = True) -> str:
        words = [
            self._vocab[i] for i in ids if not (skip_special_tokens and i in (self.BOS, self.EOS))
        ]
        return " ".join(words)


def test_truncator_leaves_short_text_byte_identical() -> None:
    truncate = TokenWindowTruncator(_WordTokenizer(), 16)
    text = "Which  emission\tlimits apply here?"
    # Whitespace and all: a text inside the window is never round-tripped.
    assert truncate(text) is text


def test_truncator_cuts_on_the_model_token_boundary() -> None:
    tokenizer = _WordTokenizer()
    truncate = TokenWindowTruncator(tokenizer, 10)
    text = " ".join(f"word{i}" for i in range(40))

    out = truncate(text)

    # 10 tokens = <s> + 8 content words + </s>.
    assert out == " ".join(f"word{i}" for i in range(8))
    assert tokenizer.encode(out, add_special_tokens=True) == tokenizer.encode(
        text,
        add_special_tokens=True,
        truncation=True,
        max_length=10,
    )


def test_truncator_output_always_fits_the_window() -> None:
    tokenizer = _WordTokenizer()
    truncate = TokenWindowTruncator(tokenizer, 12)
    for length in (12, 13, 50, 500):
        out = truncate(" ".join(f"w{i}" for i in range(length)))
        assert len(tokenizer.encode(out, add_special_tokens=True)) <= 12


def test_truncator_shaves_a_token_when_the_round_trip_grows() -> None:
    """A decode->encode round trip that gains a token must still converge."""

    class _GrowingTokenizer(_WordTokenizer):
        def decode(self, ids, skip_special_tokens: bool = True) -> str:
            # Simulate sentencepiece splitting the cut word in two on re-encode.
            return super().decode(ids, skip_special_tokens) + " tail"

    tokenizer = _GrowingTokenizer()
    truncate = TokenWindowTruncator(tokenizer, 10)
    out = truncate(" ".join(f"word{i}" for i in range(40)))
    assert len(tokenizer.encode(out, add_special_tokens=True)) <= 10


def test_truncator_rejects_a_window_with_no_room_for_specials() -> None:
    with pytest.raises(ValueError, match="max_tokens"):
        TokenWindowTruncator(_WordTokenizer(), 1)


def test_truncator_passes_empty_text_through() -> None:
    assert TokenWindowTruncator(_WordTokenizer(), 8)("") == ""
