"""Tests for the boilerplate image filter: house-style images are dropped at QUERY time.

Nothing is dropped at ingest. Everything runs against a database built inside the
test; no shard, no model and no agent data is opened.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from polder_agent_confluence.config import Settings
from polder_agent_confluence.rag import synthesize
from polder_agent_confluence.rag.synthesize import (
    _build_sources_payload,
    boilerplate_media_ids,
    invalidate_media_ref_cache,
)
from polder_agent_confluence.storage.database import Database

_LOGO = "a" * 64  # on every page: house style
_SCREENSHOT = "b" * 64  # on one page: content


@pytest.fixture(autouse=True)
def _clean_cache():
    invalidate_media_ref_cache()
    yield
    invalidate_media_ref_cache()


def _image(media_id: str, file_name: str) -> dict:
    return {
        "media_id": media_id,
        "file_name": file_name,
        "mime": "image/png",
        "caption": "",
        "width": 800,
        "height": 600,
        "attachment_id": "20020001",
    }


def _chunk(images: list[dict]) -> dict:
    return {
        "title": "Configure signature",
        "space_key": "HANDBOOK",
        "page_id": "12345",
        "url": "",
        "score": 0.42,
        "chunk": "Step 1",
        "chunk_index": 0,
        "images": images,
    }


def _seed(db_path: Path, logo_pages: int) -> None:
    db = Database(db_path)
    db.initialize()
    for i in range(logo_pages):
        db.upsert_media_ref(_LOGO, "page", f"page-{i}", "logo.png", position=0)
    db.upsert_media_ref(_SCREENSHOT, "page", "12345", "step1.png", position=1)
    db.close()


def _settings(db_path: Path, threshold: int) -> Settings:
    settings = Settings()
    settings.storage.database_path = str(db_path)
    settings.media.boilerplate_ref_threshold = threshold
    return settings


# --- one batched query ---------------------------------------------------


def test_counts_for_a_whole_set_come_back_in_one_call(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=3)

    db = Database(db_path)
    try:
        counts = db.count_media_refs([_LOGO, _SCREENSHOT, "c" * 64])
    finally:
        db.close()

    # Unknown ids come back as 0 instead of missing from the mapping.
    assert counts == {_LOGO: 3, _SCREENSHOT: 1, "c" * 64: 0}


def test_repeated_refs_to_the_same_page_count_once(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    db = Database(db_path)
    db.initialize()
    db.upsert_media_ref(_LOGO, "page", "12345", "logo.png", position=0)
    db.upsert_media_ref(_LOGO, "page", "12345", "letterhead.png", position=1)
    db.upsert_media_ref(_LOGO, "page", "99999", "logo.png", position=0)
    try:
        assert db.count_media_refs([_LOGO]) == {_LOGO: 2}
    finally:
        db.close()


def test_an_empty_request_does_not_hit_the_database(tmp_path: Path) -> None:
    db = Database(tmp_path / "confluence.db")
    db.initialize()
    try:
        assert db.count_media_refs([]) == {}
        assert db.count_media_refs(["", None]) == {}
    finally:
        db.close()


def test_a_large_set_is_chunked_instead_of_overflowing_sqlite(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    db = Database(db_path)
    db.initialize()
    ids = [f"{i:064d}" for i in range(1200)]
    db.upsert_media_ref(ids[0], "page", "12345", "a.png", position=0)
    try:
        counts = db.count_media_refs(ids)
    finally:
        db.close()
    assert len(counts) == 1200
    assert counts[ids[0]] == 1
    assert counts[ids[500]] == 0


def test_one_query_per_batch_not_one_per_media_id(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=3)

    db = Database(db_path)
    conn = db._get_conn()
    executed: list[str] = []
    conn.set_trace_callback(executed.append)
    try:
        db.count_media_refs([_LOGO, _SCREENSHOT, "c" * 64])
    finally:
        conn.set_trace_callback(None)
        db.close()

    assert len([sql for sql in executed if "media_refs" in sql]) == 1


# --- filtering at query time ---------------------------------------------


def test_images_above_the_threshold_are_dropped(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)
    chunks = [_chunk([_image(_LOGO, "logo.png"), _image(_SCREENSHOT, "step1.png")])]

    dropped = boilerplate_media_ids(chunks, settings, project_root=tmp_path)
    assert dropped == {_LOGO}

    payload = _build_sources_payload(chunks, 1500, "", drop_media_ids=dropped)
    assert [i["media_id"] for i in payload[0]["images"]] == [_SCREENSHOT]


def test_an_image_exactly_on_the_threshold_is_kept(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=20)
    settings = _settings(db_path, threshold=20)
    chunks = [_chunk([_image(_LOGO, "logo.png")])]

    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == set()


def test_threshold_zero_disables_the_filter(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=500)
    settings = _settings(db_path, threshold=0)
    chunks = [_chunk([_image(_LOGO, "logo.png"), _image(_SCREENSHOT, "step1.png")])]

    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == set()

    payload = _build_sources_payload(chunks, 1500, "", drop_media_ids=set())
    assert [i["media_id"] for i in payload[0]["images"]] == [_LOGO, _SCREENSHOT]


def test_the_default_threshold_is_twenty() -> None:
    assert Settings().media.boilerplate_ref_threshold == 20


def test_a_missing_database_never_hides_anything(tmp_path: Path) -> None:
    settings = _settings(tmp_path / "does-not-exist.db", threshold=1)
    chunks = [_chunk([_image(_LOGO, "logo.png")])]
    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == set()


def test_chunks_without_images_skip_the_lookup(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)
    assert boilerplate_media_ids([_chunk([])], settings, project_root=tmp_path) == set()


def test_a_relative_database_path_resolves_against_the_project_root(tmp_path: Path) -> None:
    (tmp_path / "data").mkdir()
    db_path = tmp_path / "data" / "confluence.db"
    _seed(db_path, logo_pages=25)

    settings = Settings()
    settings.storage.database_path = "data/confluence.db"
    settings.media.boilerplate_ref_threshold = 20
    chunks = [_chunk([_image(_LOGO, "logo.png")])]

    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == {_LOGO}


# --- per-process cache with mtime invalidation ---------------------------


def test_counts_are_cached_until_the_database_changes(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)
    chunks = [_chunk([_image(_LOGO, "logo.png")])]

    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == {_LOGO}

    calls: list[list[str]] = []
    original = Database.count_media_refs

    def _spy(self, media_ids):
        media_ids = list(media_ids)
        calls.append(media_ids)
        return original(self, media_ids)

    Database.count_media_refs = _spy  # type: ignore[method-assign]
    try:
        # Same answer, no second query: the database has not changed.
        assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == {_LOGO}
        assert calls == []

        # A rewritten database (new mtime) drops the cache.
        db = Database(db_path)
        db.initialize()
        db.upsert_media_ref(_SCREENSHOT, "page", "55555", "step1.png", position=0)
        db.close()
        import os

        stat = db_path.stat()
        os.utime(db_path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))

        assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == {_LOGO}
        assert calls == [[_LOGO]]
    finally:
        Database.count_media_refs = original  # type: ignore[method-assign]


def test_only_unknown_ids_are_looked_up_again(tmp_path: Path) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)

    boilerplate_media_ids([_chunk([_image(_LOGO, "logo.png")])], settings, project_root=tmp_path)

    calls: list[list[str]] = []
    original = Database.count_media_refs

    def _spy(self, media_ids):
        media_ids = list(media_ids)
        calls.append(media_ids)
        return original(self, media_ids)

    Database.count_media_refs = _spy  # type: ignore[method-assign]
    try:
        both = [_image(_LOGO, "logo.png"), _image(_SCREENSHOT, "step1.png")]
        assert boilerplate_media_ids([_chunk(both)], settings, project_root=tmp_path) == {_LOGO}
    finally:
        Database.count_media_refs = original  # type: ignore[method-assign]

    assert calls == [[_SCREENSHOT]]  # the logo count came from the cache


def test_a_failing_lookup_degrades_to_no_filtering(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)

    def _boom(self, media_ids):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(Database, "count_media_refs", _boom)
    chunks = [_chunk([_image(_LOGO, "logo.png")])]
    assert boilerplate_media_ids(chunks, settings, project_root=tmp_path) == set()


def test_synthesize_applies_the_filter_before_answering(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "confluence.db"
    _seed(db_path, logo_pages=25)
    settings = _settings(db_path, threshold=20)
    settings.research.chunk_char_limit = 400
    chunks = [_chunk([_image(_LOGO, "logo.png"), _image(_SCREENSHOT, "step1.png")])]

    class _Synth:
        def generate(self, prompt, max_new_tokens, cancel_criteria=None):
            return "Answer [1]"

    monkeypatch.setattr(synthesize, "_get_synthesizer", lambda cfg, root: _Synth())

    result = synthesize.synthesize("how?", chunks, settings, project_root=tmp_path)

    assert result["answer"] == "Answer [1]"
    assert [i["media_id"] for i in result["sources"][0]["images"]] == [_SCREENSHOT]
