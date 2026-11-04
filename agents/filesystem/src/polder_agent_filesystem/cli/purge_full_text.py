"""Purge extracted text that is no longer reachable by the pipeline.

Two classes of rows keep a full_text copy that no pipeline run will ever refresh or clear,
so they survive every re-parse:

1. ``files`` rows with status='missing': the file left the corpus (deleted, moved, or newly
   excluded). ``mark_missing`` flips the status but keeps the text. They are invisible to
   search (``get_files_with_text_for_domain`` requires status='active'), yet the text stays
   on disk indefinitely.
2. ``file_versions`` rows: ``archive_generation`` copies the current text here BEFORE a
   re-parse overwrites it. A re-parse therefore *moves* old text rather than destroying it,
   and ``rollback_file`` can put it back.

Run this AFTER a pipeline run (so newly excluded files are already 'missing') and BEFORE the
database file is copied or backed up anywhere.

Reports only counts, never text. Requires --yes to write anything.

    polder-filesystem-purge-full-text              # dry run: counts only
    polder-filesystem-purge-full-text --yes        # purge and VACUUM
"""

import argparse
import sqlite3
import sys
from pathlib import Path

from polder_agent_filesystem.config import load_config


def _counts(con: sqlite3.Connection) -> dict[str, int]:
    q = con.execute
    return {
        "missing_with_text": q(
            "SELECT COUNT(*) FROM files WHERE status = 'missing' AND full_text IS NOT NULL"
        ).fetchone()[0],
        "archived": q("SELECT COUNT(*) FROM file_versions").fetchone()[0],
        "active_with_text": q(
            "SELECT COUNT(*) FROM files WHERE status = 'active' AND full_text IS NOT NULL"
        ).fetchone()[0],
    }


def main(argv: list[str] | None = None) -> int:
    """Report (and with --yes, purge) unreachable full_text; returns the exit code."""
    ap = argparse.ArgumentParser(
        description=(__doc__ or "").split("\n\n", 1)[0],
    )
    ap.add_argument(
        "--config",
        "-c",
        default=None,
        help="Configuration file (default: POLDER_FILESYSTEM_CONFIG, then config.yaml, "
        "then config.example.yaml in the agent directory)",
    )
    ap.add_argument(
        "--yes", action="store_true", help="actually write; without it this is a dry run"
    )
    args = ap.parse_args(argv)

    db_path = Path(load_config(args.config).storage.database_path)
    if not db_path.exists():
        print(f"database not found: {db_path}")
        return 1

    size_before = db_path.stat().st_size
    con = sqlite3.connect(str(db_path))
    try:
        before = _counts(con)
        print(f"database        : {db_path}")
        print(f"size            : {size_before / 1024 / 1024:.1f} MB\n")
        print(
            f"  missing rows holding text : {before['missing_with_text']:>7}"
            "   -> full_text/text_hash cleared"
        )
        print(f"  archived generations      : {before['archived']:>7}   -> deleted")
        print(
            f"  active rows holding text  : {before['active_with_text']:>7}"
            "   -> untouched (these are the live index)"
        )

        if not args.yes:
            print("\nDry run: nothing written. Re-run with --yes to apply.")
            return 0

        # Text first, VACUUM second: SQLite keeps deleted rows in free pages
        # until the file is rewritten, so skipping VACUUM would leave the plain
        # text recoverable inside the database file.
        con.execute("UPDATE files SET full_text = NULL, text_hash = NULL WHERE status = 'missing'")
        con.execute("DELETE FROM file_versions")
        con.commit()
        con.execute("VACUUM")
        con.commit()

        after = _counts(con)
    finally:
        con.close()

    size_after = db_path.stat().st_size
    print("\nAfter:")
    print(f"  missing rows holding text : {after['missing_with_text']:>7}")
    print(f"  archived generations      : {after['archived']:>7}")
    print(f"  active rows holding text  : {after['active_with_text']:>7}")
    print(
        f"  size                      : {size_after / 1024 / 1024:.1f} MB "
        f"(-{(size_before - size_after) / 1024 / 1024:.1f} MB reclaimed)"
    )

    if after["missing_with_text"] or after["archived"]:
        print("\nWARNING: rows remain; the purge did not fully apply.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
