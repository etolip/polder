"""One synthesis at a time.

The inference server is shared and usually runs a single slot. Serializing synthesis requests
in this process keeps latency predictable, and it lets a disconnected stream close its
upstream connection before the next request reaches the server. The lock is a process-global
``asyncio.Lock``, built lazily so it binds to the running event loop.
"""

from __future__ import annotations

import asyncio

_synthesis_lock: asyncio.Lock | None = None


def get_synthesis_lock() -> asyncio.Lock:
    """Lazily build the lock so it binds to the running event loop."""
    global _synthesis_lock
    if _synthesis_lock is None:
        _synthesis_lock = asyncio.Lock()
    return _synthesis_lock


def reset_for_tests() -> None:
    """Drop the cached lock so the next caller (a fresh event loop) gets a new one."""
    global _synthesis_lock
    _synthesis_lock = None
