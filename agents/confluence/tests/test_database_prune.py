"""Stale pages leave the database on a re-ingest.

The ingest is an upsert, so a page that drops out of the export used to stay forever. That
made the revision filter in xml_parser.py pointless at first: the revision rows of a space
simply stayed and kept feeding the shards.

Everything in memory; no export is opened.
"""

from __future__ import annotations

import logging

from polder_agent_confluence.storage.database import Database


def _db() -> Database:
    db = Database(":memory:")
    db.initialize()
    db.upsert_space("HANDBOOK", source="zip")
    return db


def _page(db: Database, page_id: str) -> int:
    db_id, _ = db.upsert_page(
        space_key="HANDBOOK", page_id=page_id, title="t", full_text="text", extraction_version=2
    )
    return db_id


def test_pages_outside_the_export_are_removed() -> None:
    db = _db()
    for pid in ("10001", "10002", "10003"):
        _page(db, pid)
    assert db.prune_pages("HANDBOOK", ["10001"]) == 2
    left = [r["page_id"] for r in db._get_conn().execute("SELECT page_id FROM pages").fetchall()]
    assert left == ["10001"]


def test_attachments_and_media_refs_go_with_the_page() -> None:
    db = _db()
    keep_id = _page(db, "10001")
    drop_id = _page(db, "10002")
    conn = db._get_conn()
    for db_id, aid in ((keep_id, "1"), (drop_id, "2")):
        conn.execute(
            "INSERT INTO attachments (page_id_fk, space_key, attachment_id, "
            "file_name, extraction_version, ingested_at) "
            "VALUES (?,?,?,?,2,'2026-08-14T00:00:00Z')",
            (db_id, "HANDBOOK", aid, "x.png"),
        )
    conn.execute(
        "INSERT INTO media (media_id, ext, mime, byte_size, created_at) "
        "VALUES (?,'png','image/png',1,'2026-08-14T00:00:00Z')",
        ("a" * 64,),
    )
    for pid in ("10001", "10002"):
        conn.execute(
            "INSERT INTO media_refs (media_id, ref_kind, ref_id, file_name) VALUES (?,'page',?,?)",
            ("a" * 64, pid, "x.png"),
        )
    conn.commit()

    db.prune_pages("HANDBOOK", ["10001"])

    assert [r["attachment_id"] for r in conn.execute("SELECT attachment_id FROM attachments")] == [
        "1"
    ]
    assert [r["ref_id"] for r in conn.execute("SELECT ref_id FROM media_refs")] == ["10001"]
    # The media row stays: the same bytes may still be used elsewhere.
    assert conn.execute("SELECT COUNT(*) c FROM media").fetchone()["c"] == 1


def test_other_spaces_are_untouched() -> None:
    db = _db()
    db.upsert_space("ENG", source="zip")
    _page(db, "10001")
    db.upsert_page(
        space_key="ENG", page_id="900", title="t", full_text="text", extraction_version=2
    )
    db.prune_pages("HANDBOOK", ["10001"])
    assert (
        db._get_conn().execute("SELECT COUNT(*) c FROM pages WHERE space_key='ENG'").fetchone()["c"]
        == 1
    )


def test_an_empty_keep_list_never_wipes_a_space(caplog) -> None:
    """A parser that suddenly recognizes nothing must not empty the corpus."""
    db = _db()
    _page(db, "10001")
    with caplog.at_level(logging.WARNING, logger="confluence.storage.database"):
        assert db.prune_pages("HANDBOOK", []) == 0
    assert db._get_conn().execute("SELECT COUNT(*) c FROM pages").fetchone()["c"] == 1
    assert [r for r in caplog.records if "empty keep list" in r.getMessage()]


def test_pruning_nothing_is_a_no_op() -> None:
    db = _db()
    _page(db, "10001")
    assert db.prune_pages("HANDBOOK", ["10001"]) == 0
