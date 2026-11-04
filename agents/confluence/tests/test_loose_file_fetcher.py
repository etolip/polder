"""Tests for LooseFileFetcher: standalone documents dropped directly in exports/.

Covers spaces that could not be exported as a Confluence ZIP and are instead
supplied as loose PDF/DOCX files placed directly next to the ZIP exports.
"""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

from polder_agent_confluence.config import LooseFilesConfig, Settings
from polder_agent_confluence.fetcher.loose_file_fetcher import LooseFileFetcher
from polder_agent_confluence.storage.database import Database


def _settings(**loose_files_kwargs) -> Settings:
    settings = Settings()
    settings.loose_files = LooseFilesConfig(**loose_files_kwargs)
    return settings


def _db() -> Database:
    db = Database(":memory:")
    db.initialize()
    return db


def test_fetch_returns_empty_when_disabled(tmp_path: Path) -> None:
    settings = _settings(enabled=False, space_key="FIN", space_name="Finance procedures")
    db = _db()
    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)

    assert fetcher.fetch() == {}


def test_fetch_returns_empty_when_no_space_key_configured(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="", space_name="Finance procedures")
    db = _db()
    (tmp_path / "doc.pdf").write_bytes(b"%PDF-1.4\n" + b"x" * (11 * 1024))
    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)

    assert fetcher.fetch() == {}


def test_fetch_indexes_loose_pdf_as_page(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="FIN", space_name="Finance procedures")
    db = _db()
    (tmp_path / "FIN-Namingconventions.pdf").write_bytes(b"%PDF-1.4\n" + b"x" * (11 * 1024))

    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)
    with patch(
        "polder_agent_confluence.fetcher.loose_file_fetcher.extract_attachment_text",
        return_value="Naming conventions body text",
    ):
        totals = fetcher.fetch()

    assert totals == {"FIN": 1}
    row = (
        db._get_conn()
        .execute("SELECT space_key, page_id, title, full_text, source FROM pages")
        .fetchone()
    )
    assert row["space_key"] == "FIN"
    assert row["page_id"] == "local:FIN-Namingconventions.pdf"
    assert row["title"] == "FIN-Namingconventions"
    assert row["full_text"] == "Naming conventions body text"
    assert row["source"] == "local_file"


def test_fetch_skips_files_below_min_size(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="FIN", space_name="Finance procedures")
    db = _db()
    (tmp_path / "tiny.pdf").write_bytes(b"%PDF-1.4\ntoo small")

    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)
    assert fetcher.fetch() == {}


def test_fetch_skips_disallowed_extensions(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="FIN", space_name="Finance procedures")
    db = _db()
    (tmp_path / "notes.txt").write_bytes(b"x" * (11 * 1024))

    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)
    assert fetcher.fetch() == {}


def test_fetch_ignores_unzipped_subfolder(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="FIN", space_name="Finance procedures")
    db = _db()
    unzipped = tmp_path / "unzipped"
    unzipped.mkdir()
    (unzipped / "leftover.pdf").write_bytes(b"%PDF-1.4\n" + b"x" * (11 * 1024))

    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)
    assert fetcher.fetch() == {}


def test_fetch_skips_file_with_no_extractable_text(tmp_path: Path) -> None:
    settings = _settings(enabled=True, space_key="FIN", space_name="Finance procedures")
    db = _db()
    (tmp_path / "blank.pdf").write_bytes(b"%PDF-1.4\n" + b"x" * (11 * 1024))

    fetcher = LooseFileFetcher(settings, db, exports_dir=tmp_path)
    with patch(
        "polder_agent_confluence.fetcher.loose_file_fetcher.extract_attachment_text",
        return_value="   ",
    ):
        assert fetcher.fetch() == {"FIN": 0}
