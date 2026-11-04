"""Single-rerank-at-a-time queue.

The cross-encoder is CPU-bound and shares state. Two scoring passes at once would not corrupt
anything (sentence-transformers is thread-safe), but they double peak memory and degrade latency
under contention, so requests are serialized with a process-wide ``asyncio.Lock``.
"""

from __future__ import annotations

import asyncio

_rerank_lock: asyncio.Lock | None = None


def get_rerank_lock() -> asyncio.Lock:
    """Lazily build the lock so it binds to the running event loop."""
    global _rerank_lock
    if _rerank_lock is None:
        _rerank_lock = asyncio.Lock()
    return _rerank_lock


def reset_lock() -> None:
    """Drop the cached lock so the next request binds a fresh one to the current event loop."""
    global _rerank_lock
    _rerank_lock = None
