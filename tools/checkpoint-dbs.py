#!/usr/bin/env python3
"""Operator tool: checkpoint the agent SQLite databases before you copy or back them up.

The agents run their databases in WAL mode: recent transactions live in a `<db>-wal` file next
to the database. If you copy only the `.db` file (a backup, a transfer to another machine, a
snapshot of the data directory) without checkpointing first, you capture a half snapshot, and
on the other side that shows up as "database disk image is malformed". This script folds the
WAL back into the database and truncates it, so the file on disk is complete and consistent.

Just as important: `wal_checkpoint(TRUNCATE)` reports `busy` as soon as ANOTHER process still
has the database open. That doubles as the safety check before a copy: copying a database
while an agent server or an ingest run is writing to it is exactly how you break one.

Agents are discovered under `agents/`; the database path comes from `storage.database_path` in
each agent's configuration (see the agent README for the load order).

Examples:

    # Checkpoint everything (stop the agents first!):
    uv run python tools/checkpoint-dbs.py

    # Only look, write nothing:
    uv run python tools/checkpoint-dbs.py --report

    # Checkpoint plus a quick integrity check (PRAGMA quick_check):
    uv run python tools/checkpoint-dbs.py --check

    # Full check including all indexes; takes minutes on hundreds of MB:
    uv run python tools/checkpoint-dbs.py --deep

    # A subset, or another checkout:
    uv run python tools/checkpoint-dbs.py --agents confluence,jira
    uv run python tools/checkpoint-dbs.py --root /srv/polder

Exit code 1 as soon as a database is busy, unreadable, or damaged, so you can call this from a
backup script.

Privacy: this script only reads PRAGMA results (checkpoint counters and the integrity verdict),
never the content of rows.
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
import time
from pathlib import Path

from agent_discovery import (
    configured_path,
    default_root,
    discover_agents,
    load_agent_config,
    select_agents,
    warn,
)


def _mb(num_bytes: int) -> str:
    return f"{num_bytes / (1024 * 1024):.1f} MB"


def checkpoint(
    agent: str, db_path: Path, *, report_only: bool, run_check: bool, deep: bool = False
) -> bool:
    """Checkpoint one database. Returns True for a clean outcome."""
    if not db_path.exists():
        print(f"[{agent}] skipped: no database at {db_path}")
        return True

    size = db_path.stat().st_size
    wal = db_path.with_name(db_path.name + "-wal")
    shm = db_path.with_name(db_path.name + "-shm")
    wal_size = wal.stat().st_size if wal.exists() else 0
    side = []
    if wal.exists():
        side.append(f"-wal {_mb(wal_size)}")
    if shm.exists():
        side.append("-shm")
    suffix = f" | {', '.join(side)}" if side else ""
    print(f"[{agent}] {db_path.name} {_mb(size)}{suffix}")

    if report_only:
        if wal_size:
            print(
                f"[{agent}] note: {_mb(wal_size)} of data is not checkpointed yet in the WAL; "
                f"do not copy the .db without a checkpoint."
            )
        return True

    try:
        conn = sqlite3.connect(str(db_path))
    except sqlite3.Error as exc:
        print(f"[{agent}] ERROR: cannot open the database: {exc}")
        return False

    ok = True
    try:
        busy, log_frames, checkpointed = conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
        if busy:
            print(
                f"[{agent}] ERROR: the database is in use by another process; stop the agent "
                f"server and try again. ({checkpointed}/{log_frames} frames processed)"
            )
            ok = False
        else:
            print(f"[{agent}] checkpoint OK: {checkpointed} frames written back, WAL truncated.")

        if run_check:
            # quick_check verifies the page structure and the records; the full
            # integrity_check also cross-checks every index against its table and runs for
            # minutes on a database of hundreds of MB. For "is this file complete and safe to
            # copy" quick_check is enough; --deep forces the full check.
            pragma = "integrity_check" if deep else "quick_check"
            label = "full integrity" if deep else "integrity (quick)"
            print(f"[{agent}] checking {label} on {_mb(size)}...", flush=True)
            started = time.monotonic()
            verdict = conn.execute(f"PRAGMA {pragma}").fetchone()[0]
            elapsed = time.monotonic() - started
            if verdict == "ok":
                print(f"[{agent}] {label} OK ({elapsed:.1f}s)")
            else:
                print(f"[{agent}] ERROR: {label} failed after {elapsed:.1f}s: {verdict}")
                ok = False
    except KeyboardInterrupt:
        print(
            f"\n[{agent}] interrupted by the user; the checkpoint itself had finished, only the "
            f"check was skipped."
        )
        raise
    except sqlite3.DatabaseError as exc:
        print(f"[{agent}] ERROR: {exc}")
        ok = False
    finally:
        conn.close()

    remaining = wal.stat().st_size if wal.exists() else 0
    if remaining:
        print(f"[{agent}] note: {_mb(remaining)} still in the WAL.")
    return ok


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Checkpoint the agent databases so the .db files are safe to copy."
    )
    parser.add_argument(
        "--agents",
        default="",
        help="Comma-separated subset of the discovered agents (default: all).",
    )
    parser.add_argument(
        "--report",
        action="store_true",
        help="Only report; write nothing to the databases.",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Also run a quick integrity check (PRAGMA quick_check).",
    )
    parser.add_argument(
        "--deep",
        action="store_true",
        help=(
            "Make --check thorough (PRAGMA integrity_check): also cross-checks every index "
            "against its table. Takes minutes on a database of hundreds of MB."
        ),
    )
    parser.add_argument(
        "--root",
        default=None,
        help="Project root of another checkout (default: POLDER_ROOT or the working directory).",
    )
    args = parser.parse_args()

    root = Path(args.root).resolve() if args.root else default_root()
    selected = select_agents(parser, root, args.agents)
    if not discover_agents(root):
        print(f"No agents found under {root / 'agents'}.", file=sys.stderr)
        return 1

    failures: list[str] = []
    for agent in selected:
        config = load_agent_config(root, agent)
        if config.problem:
            warn(f"[{agent}] {config.problem}")
            failures.append(agent)
            continue
        db_path = configured_path(config, "storage", "database_path")
        if db_path is None:
            print(f"[{agent}] skipped: the configuration sets no storage.database_path")
            continue
        if not checkpoint(
            agent,
            db_path,
            report_only=args.report,
            run_check=args.check or args.deep,
            deep=args.deep,
        ):
            failures.append(agent)

    print()
    if failures:
        print(f"Not clean: {', '.join(failures)}. Do not copy the databases yet.")
        return 1
    print(
        "All selected databases are checkpointed and ready to copy."
        if not args.report
        else "Report done."
    )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        # Ctrl+C during a check is harmless: the checkpoint is a finished transaction and the
        # connection is closed in checkpoint().
        print("Interrupted. Checkpoints that already ran stay valid.")
        sys.exit(130)
