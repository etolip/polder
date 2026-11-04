#!/usr/bin/env python3
"""Operator tool: report the byte and pixel distribution of the media stores.

`media.max_bytes` (10 MB) says nothing about what an image costs when it is decoded: a flat
diagram of 10000x7000 compresses to a few MB and grows to hundreds of MB of RGB on decode. The
threshold that matters is the pixel count, and nobody knows which value a corpus tolerates until
it is measured. This script makes that measurable.

For each agent the `media` table is queried read-only and the script reports:

  * how many rows and how much storage;
  * the byte distribution (p50/p90/p99/max): does it come close to `max_bytes`?
  * the pixel distribution (p50/p90/p99/max): what is realistic for this corpus?
  * how many rows have NO dimensions. Those are exactly the images that bypass the
    `min_dimensions` filter today, because that filter sits behind an `is not None` check;
  * how many rows exceed a series of candidate thresholds, and which threshold would reject
    nothing today.

Agents are discovered under `agents/`; the database comes from `storage.database_path` in each
agent's configuration.

Examples:

    # All agents, readable output:
    uv run python tools/media-stats.py

    # A subset, or another checkout:
    uv run python tools/media-stats.py --agents confluence,jira
    uv run python tools/media-stats.py --root /srv/polder

    # Machine-readable:
    uv run python tools/media-stats.py --json

Important: this script opens the databases **read-only** (`mode=ro`) and never writes to them.
If an uncheckpointed WAL sits next to the database, a read-only open can fail; run
`tools/checkpoint-dbs.py` first in that case.

Exit code 1 as soon as a database is unreadable.

Privacy: this script only reads the columns `media_id`, `ext`, `byte_size`, `width`, and
`height`: numbers and sha256 hashes. Never file names (those live in `media_refs` and can contain
project names), never `ocr_text`, never `caption`. The output is therefore safe to share.
"""

from __future__ import annotations

import argparse
import json
import math
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from agent_discovery import (
    configured_path,
    default_root,
    discover_agents,
    load_agent_config,
    select_agents,
)
from polder_sdk.imageguard import VECTOR_EXTENSIONS

# Candidate thresholds for media.max_pixels, in megapixels. 89.5 MP is Pillow's own
# MAX_IMAGE_PIXELS: above it Pillow raises a DecompressionBombWarning, and above twice that a
# DecompressionBombError.
THRESHOLDS_MP: tuple[float, ...] = (20.0, 30.0, 40.0, 50.0, 89.5)

# Show this many of the largest images, sorted by pixels.
TOP_LIMIT = 10

MEGAPIXEL = 1_000_000


@dataclass
class AgentStats:
    """Outcome of measuring one media table."""

    agent: str
    rows: int = 0
    total_bytes: int = 0
    # Rows with usable dimensions; the rest are counted in `dimensionless`.
    pixels: list[int] = field(default_factory=list)
    byte_sizes: list[int] = field(default_factory=list)
    dimensionless: int = 0
    # Rows without dimensions, split by extension. This decides whether the fail-closed guard
    # rejects anything: SVG is supposed to be dimensionless (vector, Pillow cannot read it) and
    # keeps its pass-through, but a raster image without a readable header is rejected, and that
    # changes full_text, so it needs an EXTRACTION_VERSION bump.
    dimensionless_by_ext: dict[str, int] = field(default_factory=dict)
    # (pixels, width, height, byte_size, ext, media_id) of the largest rows.
    top: list[tuple[int, int, int, int, str, str]] = field(default_factory=list)
    # What the configuration says today, so the report can put the measurement next to the
    # configured threshold. None = not configured.
    configured_max_bytes: int | None = None
    configured_max_pixels: int | None = None
    skipped: str = ""  # non-empty = nothing measured, not an error
    error: str = ""  # non-empty = an error, counts toward the exit code

    @property
    def measured(self) -> bool:
        return not self.skipped and not self.error and self.rows > 0


def _size(num_bytes: int) -> str:
    """Human-readable size; a store runs from a few KB to many GB."""
    if num_bytes < 1024 * 1024:
        return f"{num_bytes / 1024:.1f} KB"
    if num_bytes < 1024 * 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    return f"{num_bytes / (1024 * 1024 * 1024):.2f} GB"


def _mp(pixels: int) -> str:
    """Pixels as megapixels, with decimals so small icons do not show as 0.0."""
    return f"{pixels / MEGAPIXEL:.2f} MP"


def percentile(sorted_values: list[int], fraction: float) -> int:
    """Nearest-rank percentile over an already sorted list; 0 when empty.

    Nearest rank instead of interpolation: the result is then always a value that really occurs
    in the corpus, which is the only honest reading for "which threshold rejects nothing".
    """
    if not sorted_values:
        return 0
    rank = max(1, min(len(sorted_values), math.ceil(fraction * len(sorted_values))))
    return sorted_values[rank - 1]


def measure_agent(agent: str, root: Path) -> AgentStats:
    """Measure the media table of one agent."""
    stats = AgentStats(agent=agent)
    config = load_agent_config(root, agent)
    if config.problem:
        stats.error = config.problem
        return stats

    db_path = configured_path(config, "storage", "database_path")
    media_config = config.data.get("media")
    media_config = media_config if isinstance(media_config, dict) else {}
    stats.configured_max_bytes = media_config.get("max_bytes")
    stats.configured_max_pixels = media_config.get("max_pixels")

    if db_path is None:
        stats.skipped = "the configuration sets no storage.database_path"
        return stats
    if not db_path.exists():
        stats.skipped = f"no database at {db_path}"
        return stats

    try:
        # mode=ro: no write access, no new WAL/-shm, and the mtime stays untouched.
        conn = sqlite3.connect(f"{db_path.resolve().as_uri()}?mode=ro", uri=True)
    except sqlite3.Error as exc:
        stats.error = (
            f"cannot open the database read-only: {exc}; is there a -wal file next to it? "
            f"Run tools/checkpoint-dbs.py first."
        )
        return stats

    try:
        has_media = conn.execute(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='media'"
        ).fetchone()[0]
        if not has_media:
            stats.skipped = "no media table; this database does not have the media bookkeeping yet."
            return stats

        for media_id, ext, byte_size, width, height in conn.execute(
            "SELECT media_id, ext, byte_size, width, height FROM media"
        ):
            stats.rows += 1
            size = int(byte_size or 0)
            stats.total_bytes += size
            stats.byte_sizes.append(size)
            if width and height:
                pixels = int(width) * int(height)
                stats.pixels.append(pixels)
                stats.top.append(
                    (pixels, int(width), int(height), size, str(ext or ""), str(media_id or ""))
                )
            else:
                # Exactly the rows that bypass min_dimensions today.
                stats.dimensionless += 1
                key = str(ext or "?").lower().lstrip(".")
                stats.dimensionless_by_ext[key] = stats.dimensionless_by_ext.get(key, 0) + 1
    except sqlite3.DatabaseError as exc:
        stats.error = str(exc)
        return stats
    finally:
        conn.close()

    stats.byte_sizes.sort()
    stats.pixels.sort()
    stats.top.sort(reverse=True)
    del stats.top[TOP_LIMIT:]
    return stats


def _threshold_counts(pixels: list[int]) -> dict[str, int]:
    """How many images lie above each candidate threshold."""
    return {f"{mp:g}MP": sum(1 for p in pixels if p > mp * MEGAPIXEL) for mp in THRESHOLDS_MP}


def _safe_threshold(pixels: list[int]) -> float | None:
    """Lowest candidate threshold that would reject nothing today."""
    for mp in THRESHOLDS_MP:
        if all(p <= mp * MEGAPIXEL for p in pixels):
            return mp
    return None


def report(stats: AgentStats) -> None:
    """Print the report of one agent."""
    tag = f"[{stats.agent}]"
    if stats.error:
        print(f"{tag} ERROR: {stats.error}")
        return
    if stats.skipped:
        print(f"{tag} skipped: {stats.skipped}")
        return
    if not stats.rows:
        print(f"{tag} the media table is empty.")
        return

    print(f"{tag} {stats.rows} images, {_size(stats.total_bytes)} total")

    b = stats.byte_sizes
    limit = (
        f" | max_bytes={_size(stats.configured_max_bytes)}" if stats.configured_max_bytes else ""
    )
    print(
        f"{tag}   bytes:  p50={_size(percentile(b, 0.50))}  p90={_size(percentile(b, 0.90))}  "
        f"p99={_size(percentile(b, 0.99))}  max={_size(b[-1])}{limit}"
    )

    if stats.pixels:
        p = stats.pixels
        configured = (
            f" | max_pixels={_mp(stats.configured_max_pixels)}"
            if stats.configured_max_pixels
            else ""
        )
        print(
            f"{tag}   pixels: p50={_mp(percentile(p, 0.50))}  p90={_mp(percentile(p, 0.90))}  "
            f"p99={_mp(percentile(p, 0.99))}  max={_mp(p[-1])}{configured}"
        )
        counts = _threshold_counts(p)
        print(f"{tag}   above threshold: " + "  ".join(f">{k}={v}" for k, v in counts.items()))
        safe = _safe_threshold(p)
        if safe is None:
            print(
                f"{tag}   NOTE: there are images above every candidate threshold; choose "
                f"deliberately and expect an EXTRACTION_VERSION bump."
            )
        else:
            print(f"{tag}   max_pixels={safe:g} MP rejects nothing today (so no bump needed).")
    else:
        print(f"{tag}   pixels: no row has dimensions.")

    if stats.dimensionless:
        breakdown = "  ".join(
            f"{ext}={count}" for ext, count in sorted(stats.dimensionless_by_ext.items())
        )
        print(
            f"{tag}   WITHOUT dimensions: {stats.dimensionless} ({breakdown}); these bypass the "
            f"min_dimensions filter today."
        )
        raster = {
            ext: count
            for ext, count in stats.dimensionless_by_ext.items()
            if ext not in VECTOR_EXTENSIONS
        }
        if raster:
            listing = "  ".join(f"{e}={c}" for e, c in sorted(raster.items()))
            print(
                f"{tag}   NOTE: {sum(raster.values())} of those are raster ({listing}). The "
                f"guard rejects them (undecodable), so full_text changes and an "
                f"EXTRACTION_VERSION bump is needed."
            )
        else:
            print(
                f"{tag}   All vector; they keep their pass-through, so the guard rejects nothing."
            )

    if stats.top:
        print(f"{tag}   largest by pixels:")
        for pixels, width, height, size, ext, media_id in stats.top:
            print(
                f"{tag}     {media_id[:12]}  {width}x{height}  {_mp(pixels)}  {_size(size)}  {ext}"
            )


def to_json(stats: AgentStats) -> dict[str, Any]:
    """Machine-readable variant of the same report."""
    if stats.error:
        return {"agent": stats.agent, "error": stats.error}
    if stats.skipped:
        return {"agent": stats.agent, "skipped": stats.skipped}
    b, p = stats.byte_sizes, stats.pixels
    return {
        "agent": stats.agent,
        "rows": stats.rows,
        "total_bytes": stats.total_bytes,
        "bytes": {
            "p50": percentile(b, 0.50),
            "p90": percentile(b, 0.90),
            "p99": percentile(b, 0.99),
            "max": b[-1] if b else 0,
        },
        "pixels": {
            "p50": percentile(p, 0.50),
            "p90": percentile(p, 0.90),
            "p99": percentile(p, 0.99),
            "max": p[-1] if p else 0,
        },
        "dimensionless": stats.dimensionless,
        "dimensionless_by_ext": stats.dimensionless_by_ext,
        "above_threshold": _threshold_counts(p),
        "safe_max_pixels_mp": _safe_threshold(p),
        "configured_max_bytes": stats.configured_max_bytes,
        "configured_max_pixels": stats.configured_max_pixels,
        "top": [
            {
                "media_id": mid[:12],
                "width": w,
                "height": h,
                "pixels": px,
                "byte_size": size,
                "ext": ext,
            }
            for px, w, h, size, ext, mid in stats.top
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Report the byte and pixel distribution of the agents' media stores. "
            "Reads read-only and never writes."
        )
    )
    parser.add_argument(
        "--agents",
        default="",
        help="Comma-separated subset of the discovered agents (default: all).",
    )
    parser.add_argument(
        "--root",
        default=None,
        help="Project root of another checkout (default: POLDER_ROOT or the working directory).",
    )
    parser.add_argument(
        "--json", action="store_true", help="Machine-readable output instead of the report."
    )
    args = parser.parse_args()

    root = Path(args.root).resolve() if args.root else default_root()
    if not discover_agents(root):
        print(f"No agents found under {root / 'agents'}.", file=sys.stderr)
        return 1
    selected = select_agents(parser, root, args.agents)

    results = [measure_agent(agent, root) for agent in selected]

    if args.json:
        print(json.dumps([to_json(s) for s in results], indent=2))
    else:
        for stats in results:
            report(stats)
            print()
        if any(s.measured for s in results):
            print(
                "Choose media.max_pixels from these numbers: the lowest threshold that rejects "
                "nothing in any agent costs no re-ingest."
            )

    return 1 if any(s.error for s in results) else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("Interrupted.")
        sys.exit(130)
