"""End-to-end tests for the Jira image harvest.

Everything runs on a synthetic mini backup ZIP built inside the test,
never on a real export. The ZIP holds a tiny generated
`entities.xml` plus two generated PNGs under
`attachments/<project_id>/<issue_id>/<attachment_id>`.

Tesseract is never invoked: `pytesseract.image_to_string` is monkeypatched,
so the test passes with or without the binary installed.
"""

from __future__ import annotations

import io
import random
import zipfile
from collections.abc import Iterator
from pathlib import Path

import pytest

from polder_agent_jira.config import MediaConfig, Settings, StorageConfig
from polder_agent_jira.fetcher.zip_fetcher import ZipFetcher
from polder_agent_jira.processor.content_extractor import IMAGE_MARKER_LABEL as MARKER
from polder_agent_jira.storage.database import Database
from polder_sdk.mediastore import MediaStore

OCR_TEXT = "ERROR 500\nclick Save"
OCR_EXCERPT = "ERROR 500 click Save"

PROJECT_ID = "10000"
ISSUE_ID = "20001"
SCREENSHOT_ID = "30001"
ICON_ID = "30002"
PDF_ID = "30003"

ENTITIES_XML = f"""<?xml version="1.0" encoding="UTF-8"?>
<entity-engine-xml>
  <Project id="{PROJECT_ID}" key="TEST" name="Test project" lead="alice"/>
  <IssueType id="1" name="Bug"/>
  <Status id="1" name="Open"/>
  <Priority id="3" name="Medium"/>
  <Issue id="{ISSUE_ID}" key="TEST-1" project="{PROJECT_ID}" type="1" status="1"
         priority="3" reporter="alice" assignee="bob"
         summary="Error when saving"
         description="See !screen_shot_1.png|thumbnail! for the message."
         created="2026-01-01 10:00:00.0" updated="2026-01-02 11:00:00.0"/>
  <FileAttachment id="{SCREENSHOT_ID}" issue="{ISSUE_ID}"
                  filename="screen_shot_1.png" mimetype="image/png"/>
  <FileAttachment id="{ICON_ID}" issue="{ISSUE_ID}"
                  filename="icon.png" mimetype="image/png"/>
  <FileAttachment id="{PDF_ID}" issue="{ISSUE_ID}"
                  filename="spec.pdf" mimetype="application/pdf"/>
</entity-engine-xml>
"""


def _noise_png(width: int, height: int, seed: int = 7) -> bytes:
    """Deterministic incompressible PNG — large enough to clear min_bytes."""
    from PIL import Image

    raw = random.Random(seed).randbytes(width * height * 3)
    buf = io.BytesIO()
    Image.frombytes("RGB", (width, height), raw).save(buf, format="PNG")
    return buf.getvalue()


def _build_backup_zip(target_dir: Path) -> Path:
    """Write a synthetic Jira system-backup ZIP into `target_dir`."""
    target_dir.mkdir(parents=True, exist_ok=True)
    zip_path = target_dir / "backup-test.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("entities.xml", ENTITIES_XML)
        zf.writestr("activeobjects.xml", "<x/>")
        zf.writestr(
            f"attachments/{PROJECT_ID}/{ISSUE_ID}/{SCREENSHOT_ID}",
            _noise_png(200, 140),
        )
        # Tiny icon: below media.min_bytes, must be filtered out.
        zf.writestr(
            f"attachments/{PROJECT_ID}/{ISSUE_ID}/{ICON_ID}",
            _noise_png(24, 24, seed=9),
        )
    return zip_path


def _settings(media_root: Path, **media_overrides) -> Settings:
    media = MediaConfig(dir=str(media_root), **media_overrides)
    return Settings(
        storage=StorageConfig(database_path=":memory:"),
        media=media,
    )


@pytest.fixture
def fake_ocr(monkeypatch: pytest.MonkeyPatch) -> None:
    """Replace Tesseract with a stub — no binary required."""
    import pytesseract

    monkeypatch.setattr(
        pytesseract,
        "image_to_string",
        lambda *args, **kwargs: OCR_TEXT,
    )


@pytest.fixture
def db() -> Iterator[Database]:
    database = Database(":memory:")
    database.initialize()
    yield database
    database.close()


def _rows(database: Database, sql: str, params: tuple = ()) -> list[dict]:
    return [dict(r) for r in database._get_conn().execute(sql, params).fetchall()]


def test_zip_fetcher_harvests_image_and_ocr(tmp_path: Path, db: Database, fake_ocr) -> None:
    exports = tmp_path / "exports"
    _build_backup_zip(exports)
    media_root = tmp_path / "media"
    settings = _settings(media_root)

    counts = ZipFetcher(settings, db, exports_dir=exports).fetch()
    assert counts == {"TEST": 1}

    # --- media row + bytes on disk ---
    media_rows = _rows(db, "SELECT * FROM media")
    assert len(media_rows) == 1, "only the screenshot clears the harvest filters"
    media = media_rows[0]
    assert media["ext"] == "png"
    assert media["mime"] == "image/png"
    assert (media["width"], media["height"]) == (200, 140)
    assert media["byte_size"] > MediaConfig.min_bytes
    assert media["ocr_text"] == OCR_TEXT
    assert len(media["media_id"]) == 64

    stored = MediaStore(media_root).find(media["media_id"])
    assert stored is not None
    assert stored.is_file()
    assert stored.stat().st_size == media["byte_size"]

    # --- media_refs row ---
    refs = _rows(db, "SELECT * FROM media_refs")
    assert len(refs) == 1
    assert refs[0]["ref_kind"] == "issue"
    assert refs[0]["ref_id"] == "TEST-1"
    assert refs[0]["file_name"] == "screen_shot_1.png"
    assert db.count_media_refs(media["media_id"]) == 1

    # --- attachments.extracted_text is finally populated ---
    attachments = {r["attachment_id"]: r for r in _rows(db, "SELECT * FROM attachments")}
    assert attachments[SCREENSHOT_ID]["extracted_text"] == OCR_TEXT
    assert attachments[ICON_ID]["extracted_text"] == ""
    assert attachments[PDF_ID]["extracted_text"] == ""

    # --- markers + mimetypes in full_text ---
    full_text = _rows(db, "SELECT full_text FROM issues")[0]["full_text"]
    assert f"[{MARKER}: screen_shot_1.png — {OCR_EXCERPT}]" in full_text
    assert "!screen_shot_1.png" not in full_text
    assert (
        "ATTACHMENTS: screen_shot_1.png (image/png), icon.png (image/png), "
        "spec.pdf (application/pdf)" in full_text
    )

    # --- images are queryable per issue for the index builder ---
    for_issue = db.get_media_for_issue("TEST-1")
    assert [i["file_name"] for i in for_issue] == ["screen_shot_1.png"]
    assert for_issue[0]["media_id"] == media["media_id"]


def test_media_disabled_skips_harvest_but_still_marks(
    tmp_path: Path,
    db: Database,
    fake_ocr,
) -> None:
    exports = tmp_path / "exports"
    _build_backup_zip(exports)
    media_root = tmp_path / "media"
    settings = _settings(media_root, enabled=False)

    ZipFetcher(settings, db, exports_dir=exports).fetch()

    assert _rows(db, "SELECT * FROM media") == []
    assert _rows(db, "SELECT * FROM media_refs") == []
    assert not media_root.exists()

    full_text = _rows(db, "SELECT full_text FROM issues")[0]["full_text"]
    # The marker still normalizes the wiki token, just without an OCR excerpt.
    assert f"[{MARKER}: screen_shot_1.png]" in full_text


def test_ocr_disabled_stores_image_without_text(
    tmp_path: Path,
    db: Database,
    fake_ocr,
) -> None:
    exports = tmp_path / "exports"
    _build_backup_zip(exports)
    settings = _settings(tmp_path / "media", ocr_enabled=False)

    ZipFetcher(settings, db, exports_dir=exports).fetch()

    media_rows = _rows(db, "SELECT * FROM media")
    assert len(media_rows) == 1
    assert media_rows[0]["ocr_text"] == ""
    full_text = _rows(db, "SELECT full_text FROM issues")[0]["full_text"]
    assert f"[{MARKER}: screen_shot_1.png]" in full_text


def test_missing_tesseract_binary_degrades_gracefully(
    tmp_path: Path,
    db: Database,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failing Tesseract must not break ingestion — image is still stored."""
    import pytesseract

    def _boom(*args, **kwargs):
        raise OSError("tesseract is not installed")

    monkeypatch.setattr(pytesseract, "image_to_string", _boom)

    exports = tmp_path / "exports"
    _build_backup_zip(exports)
    counts = ZipFetcher(_settings(tmp_path / "media"), db, exports_dir=exports).fetch()

    assert counts == {"TEST": 1}
    assert len(_rows(db, "SELECT * FROM media")) == 1
    assert _rows(db, "SELECT ocr_text FROM media")[0]["ocr_text"] == ""


def test_reingest_is_idempotent(tmp_path: Path, db: Database, fake_ocr) -> None:
    exports = tmp_path / "exports"
    _build_backup_zip(exports)
    settings = _settings(tmp_path / "media")

    ZipFetcher(settings, db, exports_dir=exports).fetch()
    ZipFetcher(settings, db, exports_dir=exports).fetch()

    assert len(_rows(db, "SELECT * FROM media")) == 1
    assert len(_rows(db, "SELECT * FROM media_refs")) == 1


def test_xml_parser_keeps_numeric_ids(tmp_path: Path) -> None:
    from polder_agent_jira.processor.xml_parser import parse_entities_xml

    xml_path = tmp_path / "entities.xml"
    xml_path.write_text(ENTITIES_XML, encoding="utf-8")
    snap = parse_entities_xml(xml_path)

    attachment = snap.attachments["TEST-1"][0]
    assert attachment["attachment_id"] == SCREENSHOT_ID
    assert attachment["issue_id"] == ISSUE_ID
    assert attachment["project_id"] == PROJECT_ID
