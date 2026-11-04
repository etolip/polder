"""Query-time corpus dedupe for harvested images.

A media_id referenced by dozens of documents is house style — a logo, a
letterhead, a footer strip — not content, and shipping it with an answer only
costs the reader attention. The signal is already in the database:
``media_refs`` says how many sources claim each image.

The filter runs on the way OUT (/search, /ask) and NEVER during ingest. That
placement is the whole point: the threshold stays a config value
(``media.boilerplate_ref_threshold``) that can be raised or lowered with a
restart, where a decision baked into ``full_text`` would cost a full
re-ingest, which takes hours on a large corpus. The bytes and the rows stay
exactly where they are; only the answer payload is trimmed.

Counts are memoized per process and invalidated on the mtime of the database
file, the same pattern ``rag/search.py`` uses for its shard cache: a
pipeline run touches the file, and the next query re-reads the counts.
"""

import logging
import threading
from pathlib import Path

from polder_agent_filesystem.storage.database import Database

logger = logging.getLogger("filesystem.rag.media_filter")

# db path -> (counts by media_id, mtime of the database file when cached)
_count_cache: dict[str, tuple[dict[str, int], float]] = {}
_cache_lock = threading.Lock()


def _db_mtime(db: Database) -> float | None:
    """mtime of the database file, or None when there is nothing to key on."""
    path = getattr(db, "db_path", "")
    if not path or path == ":memory:":
        return None
    try:
        return Path(path).stat().st_mtime
    except OSError:
        return None


def _ref_counts(db: Database, media_ids: set[str]) -> dict[str, int]:
    """Ref counts for these ids, cached until the database file changes.

    Ids that turn out to have no refs are cached as 0 as well, otherwise every
    answer would re-query the same misses.
    """
    mtime = _db_mtime(db)
    if mtime is None:
        # In-memory database (tests, embedded use): nothing to invalidate on,
        # so never cache — a stale count is worse than an extra query.
        return db.count_media_refs(media_ids)

    with _cache_lock:
        cached = _count_cache.get(db.db_path)
        counts = dict(cached[0]) if cached is not None and cached[1] == mtime else {}
        missing = media_ids - counts.keys()
        if missing:
            counts.update({m: 0 for m in missing})
            counts.update(db.count_media_refs(missing))
        _count_cache[db.db_path] = (counts, mtime)
        return counts


def invalidate_ref_count_cache() -> None:
    """Drop the memoized counts (test seam / in-process pipeline run)."""
    with _cache_lock:
        _count_cache.clear()


def filter_boilerplate_images(hits: list[dict], db: Database, threshold: int) -> int:
    """Drop images referenced by more than ``threshold`` sources, in place.

    ``threshold <= 0`` disables the filter entirely (config documents 0 for
    that). Returns the number of images dropped, so the caller can log it: a
    sudden jump is the sign the threshold has been set too tight.
    """
    if threshold <= 0 or not hits:
        return 0
    ids = {img.get("media_id", "") for hit in hits for img in (hit.get("images") or [])}
    ids.discard("")
    if not ids:
        return 0

    counts = _ref_counts(db, ids)
    dropped = 0
    for hit in hits:
        images = hit.get("images") or []
        if not images:
            continue
        kept = [img for img in images if counts.get(img.get("media_id", ""), 0) <= threshold]
        dropped += len(images) - len(kept)
        hit["images"] = kept
    return dropped
