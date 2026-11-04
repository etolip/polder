"""FastAPI application of the rerank service.

Hosts a cross-encoder reranker and exposes ``POST /rerank``, which re-scores the union of
snippets returned by several agents against the user's question before the top-K goes on to the
fusion service. The service binds to loopback only (see :mod:`polder_rerank.config`).
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from polder_rerank import __version__
from polder_rerank import queue as queue_mod
from polder_rerank import reranker as reranker_mod
from polder_rerank.config import RerankSettings, get_settings
from polder_rerank.schema import RankedDocument, RerankRequest, RerankResponse

logger = logging.getLogger(__name__)


class HealthResponse(BaseModel):
    """Health-check payload."""

    status: str
    service: str
    modelLoaded: bool


class _AppState:
    """Mutable container for the singleton model and settings."""

    settings: RerankSettings | None = None
    model: Any | None = None
    model_load_error: str | None = None


state = _AppState()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Load the cross-encoder once at startup; survive a missing model."""
    state.settings = get_settings()
    state.model_load_error = None
    queue_mod.reset_lock()  # bind a fresh lock to this event loop
    try:
        state.model = reranker_mod.load_model(
            state.settings.model_name,
            max_length=state.settings.max_length,
            num_threads=state.settings.torch_num_threads,
            revision=state.settings.model_revision,
        )
        logger.info("rerank_model_ready", extra={"model_name": state.settings.model_name})
    except reranker_mod.ModelLoadError as exc:
        state.model = None
        state.model_load_error = str(exc)
        logger.error(
            "rerank_model_missing",
            extra={
                "model_name": state.settings.model_name,
                "reason": state.model_load_error,
                "hint": "see services/rerank/README.md",
            },
        )
    except Exception as exc:  # log and degrade; never crash the service at startup
        state.model = None
        state.model_load_error = str(exc)
        logger.exception("rerank_model_load_failed")
    yield
    state.model = None


app = FastAPI(title="Polder rerank service", version=__version__, lifespan=lifespan)


@app.get("/healthz", response_model=HealthResponse)
def healthz() -> HealthResponse:
    """Liveness and readiness check."""
    return HealthResponse(
        status="ok" if state.model is not None else "degraded",
        service="polder-rerank",
        modelLoaded=state.model is not None,
    )


@app.post("/rerank", response_model=RerankResponse)
async def rerank(request: RerankRequest, http_request: Request) -> RerankResponse:
    """Re-score the candidate documents and return the top-K by relevance.

    Returns 503 if the model failed to load at startup. Concurrent requests are serialized with
    an ``asyncio.Lock``.
    """
    request_id = http_request.headers.get("X-Request-ID") or str(uuid.uuid4())

    if state.model is None:
        reason = state.model_load_error or "Rerank model not loaded; see services/rerank/README.md"
        logger.warning("rerank_unavailable", extra={"request_id": request_id, "reason": reason})
        raise HTTPException(status_code=503, detail=reason)

    settings = state.settings or get_settings()
    started = time.monotonic()

    if not request.documents:
        return RerankResponse(ranked=[])

    pairs = [(doc.id, doc.text) for doc in request.documents]
    async with queue_mod.get_rerank_lock():
        ranked = reranker_mod.score_pairs(state.model, request.query, pairs)

    top_k = request.topK if request.topK is not None and request.topK > 0 else None
    truncated = ranked[: top_k or settings.top_k_after_rerank]
    duration_ms = int((time.monotonic() - started) * 1000)
    logger.info(
        "rerank_done",
        extra={
            "request_id": request_id,
            "duration_ms": duration_ms,
            "in_count": len(request.documents),
            "out_count": len(truncated),
        },
    )
    return RerankResponse(
        ranked=[RankedDocument(id=doc_id, score=score) for doc_id, score in truncated],
    )
