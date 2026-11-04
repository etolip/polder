"""Pydantic models of the rerank wire contract.

Internal API: the only caller is the API gateway, so the contract never crosses the browser
boundary and has no shared-types DTO. Field names are camelCase to match the gateway.
"""

from __future__ import annotations

from pydantic import BaseModel


class RerankDocument(BaseModel):
    """One candidate document supplied for scoring."""

    id: str
    text: str


class RerankRequest(BaseModel):
    """Inbound payload from the API gateway."""

    query: str
    documents: list[RerankDocument]
    # Overrides ``top_k_after_rerank`` from the settings, e.g. to ask for more candidates.
    topK: int | None = None


class RankedDocument(BaseModel):
    """One scored document in the response."""

    id: str
    score: float


class RerankResponse(BaseModel):
    """Result payload, sorted by score descending."""

    ranked: list[RankedDocument]
