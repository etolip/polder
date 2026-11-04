"""Tests for --dry-run: it must not write a single byte.

The database used here is built by the test itself; the agent's own
data/confluence.db is never opened. The commands run as `python -m
polder_agent_confluence.cli.run_pipeline`, the way the console script does.
"""

from __future__ import annotations

import hashlib
import sqlite3
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest
import yaml

from polder_agent_confluence.storage.database import Database


def _seeded_db(path: Path) -> None:
    """Create a small database the way a real pipeline run would."""
    db = Database(path)
    db.initialize()
    db.upsert_space("HANDBOOK", source="zip")
    db.upsert_page(
        space_key="HANDBOOK",
        page_id="12345",
        title="Set up a signature",
        full_text="Go to File.",
        extraction_version=2,
    )
    db.close()
    # Fold the WAL back into the main file so nothing but the .db remains —
    # a read-only connection cannot recover a WAL of its own.
    conn = sqlite3.connect(str(path))
    conn.execute("PRAGMA journal_mode=DELETE")
    conn.close()


def _fingerprint(path: Path) -> tuple[int, int, str]:
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns, hashlib.sha256(path.read_bytes()).hexdigest()


def _sidecars(path: Path) -> list[str]:
    return sorted(p.name for p in path.parent.iterdir() if p.name != path.name)


@pytest.fixture
def seeded(tmp_path: Path) -> Path:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    db_path = data_dir / "confluence.db"
    _seeded_db(db_path)
    return db_path


# --- Database.initialize(read_only=True) ----------------------------------


def test_read_only_open_leaves_the_file_untouched(seeded: Path) -> None:
    before = _fingerprint(seeded)

    db = Database(seeded)
    db.initialize(read_only=True)
    assert db.get_all_known_spaces() == ["HANDBOOK"]
    assert db.count_pages() == 1
    db.close()

    assert _fingerprint(seeded) == before
    # No -wal / -shm / -journal sidecar was created either.
    assert _sidecars(seeded) == []


def test_read_only_refuses_writes(seeded: Path) -> None:
    db = Database(seeded)
    db.initialize(read_only=True)
    try:
        with pytest.raises(sqlite3.OperationalError):
            db.start_pipeline_run(source="zip")
    finally:
        db.close()


def test_read_only_skips_the_schema_script(tmp_path: Path) -> None:
    """An old database without the media tables is not migrated on the fly."""
    db_path = tmp_path / "old.db"
    conn = sqlite3.connect(str(db_path))
    conn.execute("CREATE TABLE pages (id INTEGER PRIMARY KEY, space_key TEXT)")
    conn.commit()
    conn.close()
    before = _fingerprint(db_path)

    db = Database(db_path)
    db.initialize(read_only=True)
    tables = {
        r[0]
        for r in db._get_conn()
        .execute("SELECT name FROM sqlite_master WHERE type='table'")
        .fetchall()
    }
    db.close()

    assert tables == {"pages"}  # no media / media_refs / pipeline_runs created
    assert _fingerprint(db_path) == before


def test_read_only_never_creates_a_database(tmp_path: Path) -> None:
    missing = tmp_path / "data" / "nope.db"
    db = Database(missing)
    with pytest.raises(sqlite3.OperationalError):
        db.initialize(read_only=True)
    assert not missing.exists()


def test_normal_initialize_still_creates_the_schema(tmp_path: Path) -> None:
    db = Database(tmp_path / "fresh.db")
    db.initialize()
    tables = {
        r[0]
        for r in db._get_conn()
        .execute("SELECT name FROM sqlite_master WHERE type='table'")
        .fetchall()
    }
    db.close()
    assert {"pages", "media", "media_refs", "pipeline_runs"} <= tables


# --- polder-confluence-pipeline --dry-run --------------------------------


def _write_config(tmp_path: Path, db_path: Path, exports: Path) -> Path:
    config = {
        "pipeline": {"name": "test", "run_on_startup": False},
        "api": {"enabled": False},
        "storage": {"database_path": str(db_path)},
        "loose_files": {"enabled": False},
        "media": {"dir": str(tmp_path / "media")},
        "embeddings": {
            "model": "BAAI/bge-m3",
            "device": "cpu",
            "index_dir": str(tmp_path / "index"),
        },
        "logging": {
            "level": "INFO",
            "format": "plain",
            "file": str(tmp_path / "logs" / "confluence.log"),
        },
    }
    path = tmp_path / "config.yaml"
    path.write_text(yaml.safe_dump(config), encoding="utf-8")
    exports.mkdir(exist_ok=True)
    return path


_PIPELINE = [sys.executable, "-m", "polder_agent_confluence.cli.run_pipeline"]


def _run_pipeline(config: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [*_PIPELINE, "--config", str(config), *args],
        cwd=config.parent,
        capture_output=True,
        text=True,
        timeout=300,
    )


def test_dry_run_writes_nothing_at_all(tmp_path: Path, seeded: Path) -> None:
    exports = tmp_path / "exports"
    config = _write_config(tmp_path, seeded, exports)
    before = _fingerprint(seeded)

    result = _run_pipeline(config, "--dry-run")

    assert result.returncode == 0, result.stderr
    assert _fingerprint(seeded) == before
    assert _sidecars(seeded) == []
    assert "Read-only" in result.stdout
    assert "Known spaces in DB: ['HANDBOOK']" in result.stdout


def test_dry_run_on_a_fresh_install_is_not_an_error(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "confluence.db"
    config = _write_config(tmp_path, db_path, tmp_path / "exports")

    result = _run_pipeline(config, "--dry-run")

    assert result.returncode == 0, result.stderr
    assert not db_path.exists()  # a look-around never creates the database


def test_dry_run_help_states_that_nothing_is_written(tmp_path: Path) -> None:
    result = subprocess.run(
        [*_PIPELINE, "--help"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert result.returncode == 0
    assert "WRITES NOTHING" in " ".join(result.stdout.split())


# --- end-to-end: exit code 2 ----------------------------------------------


def test_missing_exports_with_a_filled_database_exits_2(tmp_path: Path, seeded: Path) -> None:
    exports = tmp_path / "exports"
    config = _write_config(tmp_path, seeded, exports)

    result = _run_pipeline(config, "--no-rebuild", "--exports-dir", str(exports))

    assert result.returncode == 2, result.stdout + result.stderr
    combined = result.stdout + result.stderr
    assert "exit code 2" in combined


def test_missing_exports_on_an_empty_database_exits_0(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "confluence.db"
    db_path.parent.mkdir()
    Database(db_path).initialize()
    exports = tmp_path / "exports"
    config = _write_config(tmp_path, db_path, exports)

    result = _run_pipeline(config, "--no-rebuild", "--exports-dir", str(exports))

    assert result.returncode == 0, result.stdout + result.stderr


def test_the_run_ends_with_a_media_summary(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "confluence.db"
    db_path.parent.mkdir()
    Database(db_path).initialize()
    exports = tmp_path / "exports"
    config = _write_config(tmp_path, db_path, exports)

    _run_pipeline(config, "--no-rebuild", "--exports-dir", str(exports))

    log = (tmp_path / "logs" / "confluence.log").read_text(encoding="utf-8", errors="replace")
    assert "Media summary" in log
    assert textwrap.dedent("harvested=0 ocr=0 ocr_cached=0") in log
