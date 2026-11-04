"""Cross-encoder reranker: loads a sentence-transformers ``CrossEncoder`` and scores pairs.

torch and sentence-transformers belong to the optional ``model`` extra. They are imported inside
:func:`load_model` only, so this module (and the service) imports without them; a missing extra
shows up as a degraded service, not as a crash.
"""

from __future__ import annotations

import contextlib
import logging
import multiprocessing
import os
import platform
from typing import Any, Protocol

logger = logging.getLogger(__name__)


class ModelLoadError(RuntimeError):
    """The cross-encoder model could not be loaded."""


class CrossEncoderLike(Protocol):
    """Structural protocol so tests can swap a stub for the real model."""

    def predict(self, pairs: list[list[str]], **kwargs: Any) -> Any: ...


def _prepare_environment() -> None:
    """Set the process environment that torch needs *before* it is imported.

    On macOS the Objective-C runtime and the system proxy lookup are not fork-safe once torch is
    loaded, and OpenMP/MKL oversubscribe threads. Thread counts and tokenizer/loky defaults are
    only set when the operator has not set them already.

    The service never downloads models at runtime: ``HF_HUB_OFFLINE`` defaults to ``1``, so the
    model must already be in the local Hugging Face cache. Set ``HF_HUB_OFFLINE=0`` for a
    one-off first start that is allowed to fetch it.
    """
    if platform.system() == "Darwin":
        os.environ["OBJC_DISABLE_INITIALIZE_FORK_SAFETY"] = "YES"
        os.environ["no_proxy"] = "*"
        with contextlib.suppress(RuntimeError):  # raised if the start method is already set
            multiprocessing.set_start_method("spawn")
        os.environ.setdefault("OMP_NUM_THREADS", "1")
        os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("LOKY_MAX_CPU_COUNT", "1")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def resolve_num_threads(configured: int) -> int:
    """Resolve the torch intra-op thread count from ``rerank.torchNumThreads`` (0 = auto).

    Auto uses one thread on macOS (fork safety) and half the logical cores elsewhere:
    hyperthreading does not help matrix multiplication, and other services on the same host
    need the remaining capacity.
    """
    if configured > 0:
        return configured
    if platform.system() == "Darwin":
        return 1
    return max(1, (os.cpu_count() or 2) // 2)


def load_model(
    model_name: str, max_length: int = 512, num_threads: int = 0, revision: str | None = None
) -> CrossEncoderLike:
    """Load the cross-encoder.

    Raises:
        ModelLoadError: if the ``model`` extra is not installed or the model cannot be loaded
            (for example because it is not in the local Hugging Face cache and the host is
            offline). The caller marks the service as degraded instead of crashing.
    """
    _prepare_environment()
    resolved_threads = resolve_num_threads(num_threads)
    try:
        import torch
        from sentence_transformers import CrossEncoder

        torch.set_num_threads(resolved_threads)
    except ImportError as exc:
        raise ModelLoadError(
            "torch and sentence-transformers are not installed; "
            f"install the 'model' extra of polder-rerank ({exc})"
        ) from exc

    try:
        # Offline, the cache resolves a pinned commit but not a branch name it never saw.
        model = CrossEncoder(model_name, max_length=max_length, revision=revision or None)
    except Exception as exc:
        raise ModelLoadError(f"failed to load cross-encoder {model_name!r}: {exc}") from exc
    logger.info(
        "rerank_model_ready",
        extra={"model_name": model_name, "torch_num_threads": resolved_threads},
    )
    return model  # type: ignore[no-any-return, unused-ignore]


def score_pairs(
    model: CrossEncoderLike,
    query: str,
    documents: list[tuple[str, str]],
) -> list[tuple[str, float]]:
    """Return ``[(doc_id, score), ...]`` sorted by score descending.

    ``documents`` is a list of ``(id, text)`` tuples. An empty list returns an empty list
    without calling the model.
    """
    if not documents:
        return []
    pairs = [[query, text] for _id, text in documents]
    raw_scores = model.predict(pairs)
    # raw_scores may be a numpy array, a list of floats, or a torch tensor. Normalize to plain
    # floats so JSON serialization is straightforward.
    scores: list[float] = []
    for score in raw_scores:
        try:
            scores.append(float(score))
        except (TypeError, ValueError):
            scores.append(float("-inf"))
    ranked = list(zip([doc_id for doc_id, _text in documents], scores, strict=True))
    ranked.sort(key=lambda pair: pair[1], reverse=True)
    return ranked
