"""The index rebuild must leave a trace in the agent's log file.

Configuring logging with ``logging.basicConfig`` (console only) would let an hour of
embedding leave no record on disk. Runs against a temporary, empty database; the agent's own
data/ is never opened. The command runs as ``python -m
polder_agent_confluence.cli.rebuild_index``, exactly as the pipeline starts it.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import yaml

from polder_agent_confluence.cli.run_pipeline import REBUILD_MODULE
from polder_agent_confluence.storage.database import Database


def test_rebuild_index_writes_to_the_agent_log(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "confluence.db"
    db_path.parent.mkdir()
    Database(db_path).initialize()

    log_file = tmp_path / "logs" / "confluence.log"
    config = tmp_path / "config.yaml"
    config.write_text(
        yaml.safe_dump(
            {
                "storage": {"database_path": str(db_path)},
                "embeddings": {"index_dir": str(tmp_path / "index"), "index_prefix": "confluence"},
                "media": {"dir": str(tmp_path / "media")},
                "logging": {"level": "INFO", "format": "json", "file": str(log_file)},
            }
        ),
        encoding="utf-8",
    )
    (tmp_path / "index").mkdir()

    result = subprocess.run(
        [sys.executable, "-m", REBUILD_MODULE, "--config", str(config)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=600,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert log_file.exists(), "the rebuild logged nothing to the log file"
    log = log_file.read_text(encoding="utf-8", errors="replace")
    assert "Nothing to do" in log
    assert "confluence.rebuild_index" in log
    # Still visible on the console as well, for the operator watching the run.
    assert "Nothing to do" in result.stdout
