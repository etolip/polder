"""Tests for the snapshot layout of the automatic Confluence export.

The exporter writes exports/<date>/ with a manifest.json and one subdirectory per
space: a Confluence full export (`<SPACE>/*.zip`) where permitted, and individual
PDFs otherwise. These tests cover discovery: which snapshot is chosen, which spaces
are usable, and where the ZipFetcher finds its ZIPs.

The hard rule guarded here: a space that the manifest names but that is missing locally
or not 'ok' is skipped, never processed and therefore never pruned. Otherwise a single
partial copy would wipe the database.

All fixtures are synthetic; no real export is ever opened.
"""

from __future__ import annotations

import json
import logging
import zipfile
from pathlib import Path

import pytest

from polder_agent_confluence.config import Settings
from polder_agent_confluence.fetcher.snapshot import ManifestError, find_snapshot
from polder_agent_confluence.fetcher.zip_fetcher import ZipFetcher
from polder_agent_confluence.storage.database import Database

# Well above the size lower bounds, so those do not come into play.
_FILLER = b"x" * 20_000


def _manifest(root: Path, spaces: list[dict], **extra) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    payload = {"base_url": "https://wiki.example.test", "spaces": spaces, **extra}
    path = root / "manifest.json"
    path.write_text(json.dumps(payload), encoding="utf-8")
    return path


def _space_row(
    key: str, method: str, *, name: str = "", status: str = "ok", files: int = 1
) -> dict:
    return {
        "key": key,
        "name": name or key,
        "method": method,
        "status": status,
        "files": files,
        "errors": [],
        "notes": [],
    }


def _write_zip(space_dir: Path, name: str = "export.zip") -> Path:
    """A ZIP without entities.xml: enough for discovery tests."""
    space_dir.mkdir(parents=True, exist_ok=True)
    path = space_dir / name
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("index.html", "<html></html>")
    return path


def _write_pdf_space(space_dir: Path, pages: list[tuple[str, str]]) -> None:
    """Lay out a pdf space: pdf/<nr>-<title>-<id>.pdf plus pages.json."""
    pdf_dir = space_dir / "pdf"
    pdf_dir.mkdir(parents=True, exist_ok=True)
    for index, (page_id, title) in enumerate(pages, start=1):
        (pdf_dir / f"{index:04d}-{title}-{page_id}.pdf").write_bytes(_FILLER)
    (space_dir / "pages.json").write_text(
        json.dumps([{"id": pid, "title": title} for pid, title in pages]),
        encoding="utf-8",
    )


def _db() -> Database:
    db = Database(":memory:")
    db.initialize()
    return db


# --- find_snapshot ---------------------------------------------------------


def test_flat_layout_without_manifest_stays_legacy(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    exports.mkdir()
    _write_zip(exports, "Confluence-space-export-HANDBOOK.zip")

    assert find_snapshot(exports) is None


def test_newest_dated_snapshot_wins(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    _manifest(exports / "20250701", [_space_row("HANDBOOK", "xml")])
    _manifest(exports / "20250815", [_space_row("HANDBOOK", "xml")])
    _write_zip(exports / "20250701" / "HANDBOOK")
    _write_zip(exports / "20250815" / "HANDBOOK")

    snapshot = find_snapshot(exports)
    assert snapshot is not None
    assert snapshot.label == "20250815"


def test_exports_dir_may_itself_be_the_snapshot(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    _manifest(exports, [_space_row("HANDBOOK", "xml")])
    _write_zip(exports / "HANDBOOK")

    snapshot = find_snapshot(exports)
    assert snapshot is not None
    assert [s.key for s in snapshot.xml_spaces()] == ["HANDBOOK"]


def test_space_methods_are_split(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    root = exports / "20250815"
    _manifest(root, [_space_row("HANDBOOK", "xml"), _space_row("FIN", "pdf", files=2)])
    _write_zip(root / "HANDBOOK")
    _write_pdf_space(root / "FIN", [("10010001", "Overview"), ("10010002", "Invoice export")])

    snapshot = find_snapshot(exports)
    assert [s.key for s in snapshot.xml_spaces()] == ["HANDBOOK"]
    assert [s.key for s in snapshot.pdf_spaces()] == ["FIN"]
    assert snapshot.skipped == []


@pytest.mark.parametrize(
    ("row", "present", "expected_reason"),
    [
        (_space_row("HANDBOOK", "xml", status="error"), True, "status"),
        (_space_row("HANDBOOK", "xml", files=0), True, "0 files"),
        (_space_row("HANDBOOK", "html"), True, "unknown export method"),
        (_space_row("HANDBOOK", "xml"), False, "missing"),
    ],
)
def test_unusable_spaces_are_skipped_with_a_reason(
    tmp_path: Path,
    row: dict,
    present: bool,
    expected_reason: str,
) -> None:
    exports = tmp_path / "exports"
    root = exports / "20250815"
    _manifest(root, [row])
    if present:
        _write_zip(root / "HANDBOOK")

    snapshot = find_snapshot(exports)
    assert snapshot.spaces == []
    assert len(snapshot.skipped) == 1
    entry, reason = snapshot.skipped[0]
    assert entry.key == "HANDBOOK"
    assert expected_reason in reason


def test_unreadable_manifest_is_an_error_not_a_silent_miss(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    root = exports / "20250815"
    root.mkdir(parents=True)
    (root / "manifest.json").write_text("{not json", encoding="utf-8")

    with pytest.raises(ManifestError):
        find_snapshot(exports)


def test_a_newer_manifest_schema_is_refused(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    _manifest(exports / "20250815", [_space_row("HANDBOOK", "xml")], schema_version=99)

    with pytest.raises(ManifestError, match="schema_version"):
        find_snapshot(exports)


# --- ZipFetcher discovery --------------------------------------------------


def test_zips_are_found_inside_the_space_subfolders(tmp_path: Path) -> None:
    exports = tmp_path / "exports"
    root = exports / "20250815"
    _manifest(root, [_space_row("HANDBOOK", "xml", name="Team Handbook"), _space_row("IT", "xml")])
    _write_zip(root / "HANDBOOK", "HANDBOOK-space-export.zip")
    _write_zip(root / "IT", "IT-space-export.zip")

    snapshot = find_snapshot(exports)
    fetcher = ZipFetcher(
        Settings(), _db(), exports_dir=exports, media_dir=tmp_path / "media", snapshot=snapshot
    )

    sources = fetcher._discover_zips()
    assert {s.manifest_key for s in sources} == {"HANDBOOK", "IT"}
    assert {s.path.parent.name for s in sources} == {"HANDBOOK", "IT"}
    assert next(s.manifest_name for s in sources if s.manifest_key == "HANDBOOK") == "Team Handbook"


def test_an_xml_space_without_a_zip_is_skipped(tmp_path: Path, caplog) -> None:
    exports = tmp_path / "exports"
    root = exports / "20250815"
    _manifest(root, [_space_row("HANDBOOK", "xml")])
    (root / "HANDBOOK").mkdir()  # directory exists, ZIP was not copied along

    snapshot = find_snapshot(exports)
    fetcher = ZipFetcher(
        Settings(), _db(), exports_dir=exports, media_dir=tmp_path / "media", snapshot=snapshot
    )

    with caplog.at_level(logging.WARNING, logger="confluence.fetcher.zip"):
        assert fetcher._discover_zips() == []
    assert any("no .zip" in r.getMessage() for r in caplog.records)


def test_a_pdf_only_snapshot_is_not_a_missing_source(tmp_path: Path) -> None:
    """Only pdf spaces means nothing for the ZipFetcher, and no exit code 2."""
    exports = tmp_path / "exports"
    root = exports / "20250815"
    _manifest(root, [_space_row("FIN", "pdf")])
    _write_pdf_space(root / "FIN", [("10010001", "Overview")])

    db = _db()
    db.upsert_space("HANDBOOK", source="zip")
    db.upsert_page(
        space_key="HANDBOOK", page_id="1", title="t", full_text="x", extraction_version=2
    )

    fetcher = ZipFetcher(
        Settings(),
        db,
        exports_dir=exports,
        media_dir=tmp_path / "media",
        snapshot=find_snapshot(exports),
    )

    assert fetcher.fetch() == {}
    assert fetcher.sources_missing is False


def test_a_known_space_name_survives_a_nameless_upsert() -> None:
    """The ZIP branch only knows the name through the manifest; empty must not erase it."""
    db = _db()
    db.upsert_space("HANDBOOK", name="Team Handbook", source="zip")
    db.upsert_space("HANDBOOK", source="zip")

    row = db._get_conn().execute("SELECT name FROM spaces WHERE space_key = 'HANDBOOK'").fetchone()
    assert row["name"] == "Team Handbook"


# --- Orchestrator ----------------------------------------------------------


def test_orchestrator_fails_loudly_on_a_broken_manifest(tmp_path: Path) -> None:
    from polder_agent_confluence.pipeline.orchestrator import Orchestrator

    exports = tmp_path / "exports"
    root = exports / "20250815"
    root.mkdir(parents=True)
    (root / "manifest.json").write_text("{broken", encoding="utf-8")

    settings = Settings()
    settings.media.dir = str(tmp_path / "media")

    result = Orchestrator(settings, _db(), project_root=tmp_path).run(exports_dir=exports)

    assert result.status == "error"
    assert "manifest.json" in (result.error_message or "")
