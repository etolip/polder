"""Tests for a run without source exports, which must not be silent.

Zero ZIPs on a fresh install is legitimate; zero ZIPs while the database
already holds pages means the exports were never copied onto the machine. All
fixtures are synthetic; no export is ever opened.
"""

from __future__ import annotations

import logging
from pathlib import Path

import pytest

from polder_agent_confluence.config import Settings
from polder_agent_confluence.fetcher.zip_fetcher import ZipFetcher
from polder_agent_confluence.storage.database import Database


@pytest.fixture
def empty_exports(tmp_path: Path):
    """A fetcher pointed at an exports directory without a single ZIP."""
    exports = tmp_path / "exports"
    exports.mkdir()
    db = Database(":memory:")
    db.initialize()
    fetcher = ZipFetcher(
        Settings(),
        db,
        exports_dir=exports,
        media_dir=tmp_path / "media",
    )
    return fetcher, db, exports


def _seed_page(db: Database) -> None:
    db.upsert_space("HANDBOOK", source="zip")
    db.upsert_page(
        space_key="HANDBOOK",
        page_id="12345",
        title="Configure signature",
        full_text="Go to File.",
        extraction_version=2,
    )


def test_empty_database_stays_a_quiet_success(empty_exports, caplog) -> None:
    fetcher, _, exports = empty_exports

    with caplog.at_level(logging.INFO, logger="confluence.fetcher.zip"):
        assert fetcher.fetch() == {}

    assert fetcher.sources_missing is False
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]
    assert any(str(exports.resolve()) in r.getMessage() for r in caplog.records)


def test_known_pages_plus_no_exports_is_a_warning(empty_exports, caplog) -> None:
    fetcher, db, exports = empty_exports
    _seed_page(db)

    with caplog.at_level(logging.INFO, logger="confluence.fetcher.zip"):
        assert fetcher.fetch() == {}

    assert fetcher.sources_missing is True
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warnings) == 1
    message = warnings[0].getMessage()
    # The searched path and the number of already known pages must both be in
    # the line — that is what makes it actionable without opening a database.
    assert str(exports.resolve()) in message
    assert "1 page(s)" in message


def test_counting_pages_never_breaks_the_run(empty_exports, caplog) -> None:
    fetcher, db, _ = empty_exports
    db.close()  # a closed handle makes count_pages() raise

    class _Broken:
        def count_pages(self):
            raise RuntimeError("database is locked")

    fetcher.db = _Broken()
    with caplog.at_level(logging.INFO, logger="confluence.fetcher.zip"):
        assert fetcher.fetch() == {}
    assert fetcher.sources_missing is False


def test_pages_are_counted_across_spaces() -> None:
    db = Database(":memory:")
    db.initialize()
    assert db.count_pages() == 0

    _seed_page(db)
    db.upsert_space("FIN", source="local_file")
    db.upsert_page(
        space_key="FIN",
        page_id="local:standards.pdf",
        title="Standards",
        full_text="text",
        extraction_version=2,
    )
    assert db.count_pages() == 2


def test_orchestrator_surfaces_the_missing_sources_flag(tmp_path: Path) -> None:
    from polder_agent_confluence.pipeline.orchestrator import Orchestrator

    exports = tmp_path / "exports"
    exports.mkdir()
    db = Database(":memory:")
    db.initialize()
    _seed_page(db)

    settings = Settings()
    settings.media.dir = str(tmp_path / "media")
    settings.loose_files.enabled = False

    result = Orchestrator(settings, db, project_root=tmp_path).run(exports_dir=exports)

    assert result.status == "ok"  # the run itself did not fail ...
    assert result.sources_missing is True  # ... but there was nothing to do
    assert result.pages_ingested == 0


def test_orchestrator_reports_no_missing_sources_on_an_empty_install(tmp_path: Path) -> None:
    from polder_agent_confluence.pipeline.orchestrator import Orchestrator

    exports = tmp_path / "exports"
    exports.mkdir()
    db = Database(":memory:")
    db.initialize()

    settings = Settings()
    settings.media.dir = str(tmp_path / "media")
    settings.loose_files.enabled = False

    result = Orchestrator(settings, db, project_root=tmp_path).run(exports_dir=exports)

    assert result.sources_missing is False
