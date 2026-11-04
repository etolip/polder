"""Query-time corpus dedupe for harvested images.

A `media_id` that shows up in dozens of issues is house style — a logo, a
letterhead, a Jira notification banner — not content. Such images are dropped
from the `images[]` payload of `/search` and `/ask`.

The filter deliberately runs at QUERY time, never during ingest: the bytes and
the `media`/`media_refs` rows stay untouched, so `media.boilerplate_ref_threshold`
can be retuned by editing the configuration and restarting the server — no re-ingest,
no re-embed, no `EXTRACTION_VERSION` bump.

Reference counts are cached per process and invalidated on the mtime of the
database file, the same pattern `rag/search.py` uses for its shard cache:
the pipeline only ever rewrites the database between runs, so a stale count can
never outlive an ingest.
"""

from __future__ import annotations

import logging
import sqlite3
import threading
from collections.abc import Iterable
from pathlib import Path

from polder_agent_jira.config import Settings
from polder_agent_jira.storage.database import Database

logger = logging.getLogger("jira.rag.media_filter")

_counts: dict[str, int] = {}
# (database path, mtime_ns, size) of the database the cached counts came from.
_cache_key: tuple[str, int, int] | None = None
_cache_lock = threading.Lock()


def invalidate_ref_count_cache() -> None:
    """Forget every cached reference count (tests, and after a manual ingest)."""
    global _cache_key
    with _cache_lock:
        _counts.clear()
        _cache_key = None


def resolve_database_path(settings: Settings, project_root: Path | str | None) -> Path:
    """Resolve `storage.database_path` the same way `resolve_media_root` does.

    Absolute values win (load_config() anchors relative ones to the configuration
    directory); relative ones in settings built in code are joined onto
    `project_root` when given.
    """
    path = Path(settings.storage.database_path)
    if path.is_absolute() or project_root is None:
        return path
    return Path(project_root) / path


def media_ref_counts(db_path: Path, media_ids: Iterable[str]) -> dict[str, int]:
    """Distinct-source counts for a set of media ids, cached per process.

    One database round-trip per set of previously unseen ids — never one per
    image. Ids the database does not know are reported as 0, and any database
    problem degrades to all-zeros so a filter failure can never blank out an
    answer's images.
    """
    wanted = list(dict.fromkeys(m for m in media_ids if m))
    if not wanted:
        return {}

    try:
        stat = db_path.stat()
    except OSError:
        # No database on disk yet: nothing has ever been referenced.
        return dict.fromkeys(wanted, 0)

    fingerprint = (str(db_path), stat.st_mtime_ns, stat.st_size)

    global _cache_key
    with _cache_lock:
        if fingerprint != _cache_key:
            if _cache_key is not None:
                logger.info("Database changed, dropping %d cached media ref-counts", len(_counts))
            _counts.clear()
            _cache_key = fingerprint

        missing = [m for m in wanted if m not in _counts]
        if missing:
            _counts.update(_query_counts(db_path, missing))

        return {m: _counts.get(m, 0) for m in wanted}


def _query_counts(db_path: Path, media_ids: list[str]) -> dict[str, int]:
    """Fetch counts for `media_ids` over a read-only connection."""
    db = Database(db_path)
    try:
        db.initialize(read_only=True)
        return db.count_media_refs_bulk(media_ids)
    except (sqlite3.Error, OSError) as exc:
        logger.warning("Could not read media ref-counts from %s: %s", db_path, exc)
        return dict.fromkeys(media_ids, 0)
    finally:
        db.close()


def filter_boilerplate_images(
    hits: list[dict],
    settings: Settings,
    project_root: Path | str | None = None,
) -> int:
    """Strip house-style images from `hits`, in place.

    Args:
        hits: search hits (or synthesizer sources) each optionally carrying an
            `images` list of `{media_id, file_name, ...}` dicts.
        settings: supplies `media.boilerplate_ref_threshold` and the database
            path; a threshold of 0 (or lower) disables the filter entirely.
        project_root: base directory for a relative `storage.database_path`.

    Returns:
        The number of image entries removed — 0 when the filter is disabled.
    """
    threshold = settings.media.boilerplate_ref_threshold
    if threshold <= 0 or not hits:
        return 0

    media_ids: list[str] = [
        str(image["media_id"])
        for hit in hits
        for image in (hit.get("images") or [])
        if isinstance(image, dict) and image.get("media_id")
    ]
    if not media_ids:
        return 0

    counts = media_ref_counts(resolve_database_path(settings, project_root), media_ids)

    dropped = 0
    for hit in hits:
        images = hit.get("images")
        if not images:
            continue
        kept = [
            image
            for image in images
            if not (
                isinstance(image, dict) and counts.get(image.get("media_id", ""), 0) > threshold
            )
        ]
        if len(kept) != len(images):
            dropped += len(images) - len(kept)
            hit["images"] = kept

    if dropped:
        logger.info("Boilerplate filter dropped %d image(s) above %d refs", dropped, threshold)
    return dropped
