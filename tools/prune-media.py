#!/usr/bin/env python3
"""Operator tool: remove orphaned images from the content-addressed media stores.

The agents store harvested images as `<media dir>/<sha256[:2]>/<sha256>.<ext>`, with the
bookkeeping in the `media` and `media_refs` tables. When a page, issue, or file leaves the
corpus, its `media_refs` rows go with it, but the bytes on disk stay behind. After a few
re-ingests that adds up to hundreds of MB of images nothing points at anymore. This script
counts those orphans and removes them, together with their `.ocr.txt` sidecar (the OCR cache)
and their derived thumbnails (`<media_id>.w<width>.webp`).

By default this is a DRY RUN: nothing is deleted until you pass `--apply`.

Agents are discovered under `agents/`. The database comes from `storage.database_path` and the
store from `media.dir` in each agent's configuration; an agent without a `media.dir` is skipped.

Examples:

    # See what could be reclaimed (deletes nothing):
    uv run python tools/prune-media.py

    # Actually clean up:
    uv run python tools/prune-media.py --apply

    # A subset, or another checkout:
    uv run python tools/prune-media.py --agents confluence,jira
    uv run python tools/prune-media.py --root /srv/polder --apply

    # Every file is an orphan (empty bookkeeping): confirm on purpose.
    uv run python tools/prune-media.py --apply --force

Important: this script opens the databases **read-only** (`mode=ro`) and never writes to them.
Rows in `media` without references are left alone, but the script reports how many there are.
If an uncheckpointed WAL sits next to the database, a read-only open can fail; run
`tools/checkpoint-dbs.py` first in that case.

Exit code 1 as soon as a database is unreadable or a deletion fails.

Privacy: this script only reads `media_id` columns (sha256 hashes) and counts files. It never
reads the content of rows or images.
"""

from __future__ import annotations

import argparse
import contextlib
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path

from agent_discovery import (
    AgentConfig,
    configured_path,
    default_root,
    discover_agents,
    load_agent_config,
    select_agents,
    warn,
)
from polder_sdk.mediastore import OCR_SIDECAR_SUFFIX, VARIANT_INFIX

# Leftover of an interrupted atomic write in polder_sdk.mediastore. Counted but never deleted:
# a running agent may be in the middle of that write.
TEMP_SUFFIX = ".part"

# Show this many orphan file names; the rest is summarized.
SAMPLE_LIMIT = 10


@dataclass
class Lookup:
    """Outcome of querying one agent's media bookkeeping."""

    # None = not usable; nothing is deleted for this agent.
    live: set[str] | None = None
    # False = a real error (counts toward the exit code); True = nothing wrong, possibly skipped.
    ok: bool = True


@dataclass
class ScanResult:
    """Outcome of one scan over an agent's media directory."""

    orphans: list[Path] = field(default_factory=list)
    orphan_bytes: int = 0
    kept: int = 0
    temp_files: int = 0

    @property
    def total(self) -> int:
        return len(self.orphans) + self.kept


def _size(num_bytes: int) -> str:
    """Human-readable size; a store runs from a few KB to many GB."""
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f} KB"
    if num_bytes < 1024 * 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    return f"{num_bytes / (1024 * 1024 * 1024):.2f} GB"


def live_media_ids(agent: str, db_path: Path) -> Lookup:
    """All media ids that at least one media_ref still points at.

    Returns `live=None` when the bookkeeping cannot be queried; nothing is deleted then,
    instead of cleaning up on suspicion. `ok` separates a harmless skip (agent not in use yet)
    from a real error (unreadable or incomplete database).
    """
    if not db_path.exists():
        print(f"[{agent}] skipped: no database at {db_path}")
        return Lookup()

    try:
        # mode=ro: no write access, no new WAL/-shm, and the mtime stays untouched.
        conn = sqlite3.connect(f"{db_path.resolve().as_uri()}?mode=ro", uri=True)
    except sqlite3.Error as exc:
        print(
            f"[{agent}] ERROR: cannot open the database read-only: {exc}\n"
            f"[{agent}] is there a -wal file next to it? Run tools/checkpoint-dbs.py first."
        )
        return Lookup(ok=False)

    try:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name IN ('media', 'media_refs')"
            )
        }
        if "media_refs" not in tables:
            print(
                f"[{agent}] skipped: no media_refs table; this database does not have the "
                f"media bookkeeping yet."
            )
            return Lookup()

        live = {row[0] for row in conn.execute("SELECT DISTINCT media_id FROM media_refs")}

        if "media" in tables:
            dangling = conn.execute(
                "SELECT COUNT(*) FROM media WHERE media_id NOT IN (SELECT media_id FROM media_refs)"
            ).fetchone()[0]
            if dangling:
                print(
                    f"[{agent}] note: {dangling} media row(s) without references stay in the "
                    f"database; this script never writes to a .db."
                )
        return Lookup(live=live)
    except sqlite3.DatabaseError as exc:
        print(f"[{agent}] ERROR: {exc}")
        return Lookup(ok=False)
    finally:
        conn.close()


def _strip_variant_suffix(stem: str) -> str:
    """Return the media id for a file name without its extension.

    For a plain image the stem is the media id itself. For a derived thumbnail
    (`<media_id>.w256`) the width has to come off, otherwise it never matches a live media id
    and the thumbnail of a live image would be deleted as an orphan.
    """
    marker = stem.rfind(VARIANT_INFIX)
    if marker > 0 and stem[marker + len(VARIANT_INFIX) :].isdigit():
        return stem[:marker]
    return stem


def scan_store(media_root: Path, live: set[str]) -> ScanResult:
    """Walk the media directory and split its files into "in use" and "orphan"."""
    result = ScanResult()
    for path in sorted(media_root.rglob("*")):
        if not path.is_file():
            continue
        name = path.name
        if name.endswith(TEMP_SUFFIX):
            result.temp_files += 1
            continue
        if name.endswith(OCR_SIDECAR_SUFFIX):
            media_id = name[: -len(OCR_SIDECAR_SUFFIX)]
        else:
            media_id = _strip_variant_suffix(path.stem)
        if media_id in live:
            result.kept += 1
            continue
        result.orphans.append(path)
        with contextlib.suppress(OSError):
            result.orphan_bytes += path.stat().st_size
    return result


def prune_agent(
    agent: str, config: AgentConfig, *, apply: bool, force: bool
) -> tuple[bool, int, int]:
    """Prune one agent. Returns (ok, number of orphans, bytes)."""
    if config.problem:
        warn(f"[{agent}] {config.problem}")
        return False, 0, 0

    db_path = configured_path(config, "storage", "database_path")
    media_root = configured_path(config, "media", "dir")
    if db_path is None or media_root is None:
        print(f"[{agent}] skipped: the configuration sets no storage.database_path or media.dir")
        return True, 0, 0
    if not media_root.exists():
        print(f"[{agent}] skipped: no media store at {media_root}")
        return True, 0, 0

    lookup = live_media_ids(agent, db_path)
    if lookup.live is None:
        return lookup.ok, 0, 0
    live = lookup.live

    scan = scan_store(media_root, live)
    print(
        f"[{agent}] {media_root}: {scan.total} files, {len(scan.orphans)} orphans "
        f"({_size(scan.orphan_bytes)}), {len(live)} media ids in use"
    )
    if scan.temp_files:
        print(
            f"[{agent}] skipped {scan.temp_files} temporary {TEMP_SUFFIX} file(s); "
            f"a write may still be in progress."
        )

    if not scan.orphans:
        print(f"[{agent}] nothing to clean up.")
        return True, 0, 0

    for path in scan.orphans[:SAMPLE_LIMIT]:
        print(f"[{agent}]   orphan: {path.name}")
    if len(scan.orphans) > SAMPLE_LIMIT:
        print(f"[{agent}]   ... and {len(scan.orphans) - SAMPLE_LIMIT} more")

    if not apply:
        print(
            f"[{agent}] DRY RUN: nothing deleted. Run with --apply to reclaim "
            f"{_size(scan.orphan_bytes)}."
        )
        return True, len(scan.orphans), scan.orphan_bytes

    if scan.kept == 0 and not force:
        print(
            f"[{agent}] REFUSED: every file in the store is an orphan. That points to an empty "
            f"or restored bookkeeping rather than real cleanup work. If it is correct anyway, "
            f"repeat with --force."
        )
        # Report zero: nothing was deleted, so the grand total must not claim otherwise.
        return False, 0, 0

    removed = 0
    reclaimed = 0
    ok = True
    for path in scan.orphans:
        try:
            size = path.stat().st_size
        except OSError:
            size = 0
        try:
            path.unlink()
        except OSError as exc:
            print(f"[{agent}] ERROR: cannot delete {path.name}: {exc}")
            ok = False
            continue
        removed += 1
        reclaimed += size

    print(f"[{agent}] deleted {removed} files, reclaimed {_size(reclaimed)}.")
    return ok, removed, reclaimed


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Delete orphaned images (and their OCR sidecars) from the agents' media stores. "
            "The default is a dry run."
        )
    )
    parser.add_argument(
        "--agents",
        default="",
        help="Comma-separated subset of the discovered agents (default: all).",
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Actually delete; without this flag the script only reports.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help=(
            "Also allow a complete clean-out (every file in the store is an orphan). Only "
            "useful together with --apply."
        ),
    )
    parser.add_argument(
        "--root",
        default=None,
        help="Project root of another checkout (default: POLDER_ROOT or the working directory).",
    )
    args = parser.parse_args()

    root = Path(args.root).resolve() if args.root else default_root()
    if not discover_agents(root):
        print(f"No agents found under {root / 'agents'}.", file=sys.stderr)
        return 1
    selected = select_agents(parser, root, args.agents)

    failures: list[str] = []
    total_orphans = 0
    total_bytes = 0
    for agent in selected:
        ok, orphans, orphan_bytes = prune_agent(
            agent, load_agent_config(root, agent), apply=args.apply, force=args.force
        )
        if not ok:
            failures.append(agent)
        total_orphans += orphans
        total_bytes += orphan_bytes

    print()
    verb = "deleted" if args.apply else "found (dry run, nothing deleted)"
    print(f"Total: {total_orphans} orphan files {verb}, {_size(total_bytes)}.")
    if failures:
        print(f"Not clean: {', '.join(failures)}. See the messages above.")
        return 1
    if not args.apply and total_orphans:
        print("Run again with --apply to delete these files.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        # Aborting is harmless: files that were already deleted were orphans, and the rest
        # simply stays in place.
        print("Interrupted. Files that were already deleted do not come back.")
        sys.exit(130)
