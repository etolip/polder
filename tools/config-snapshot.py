#!/usr/bin/env python3
"""Operator tool: record the EFFECTIVE configuration of a machine.

The profile files in `profiles/` are the archive of what each machine overrides: they live in
git, so every change has a date, an author, and a diff. What they do not show is the END
RESULT: the base configuration plus the overlay, per agent, as the agents really see it.

That gap is not theoretical. When you bump an EXTRACTION_VERSION or EMBEDDING_VERSION, you want
to be able to look back and see which model, which chunk size, and which batch size produced
that version. A snapshot committed next to the bump makes that reproducible.

Agents are discovered under `agents/` (every directory with an `agent.yaml`). Each agent's
configuration is resolved with its normal load order: the environment variable named in its
manifest, then `config.yaml`, then `config.example.yaml`.

Examples:

    # Snapshot of a profile (written to profiles/snapshots/):
    uv run python tools/config-snapshot.py --profile ingest-workstation

    # To stdout, to compare two machines:
    uv run python tools/config-snapshot.py --profile serving-box --stdout > /tmp/a.yaml
    uv run python tools/config-snapshot.py --profile ingest-workstation --stdout > /tmp/b.yaml
    diff /tmp/a.yaml /tmp/b.yaml

Secrets never end up here. The snapshot reads the configuration BEFORE environment
resolution, so `${API_KEY}` stays the placeholder that is in the file. On top of that, every
key with a suspicious name is redacted anyway, in case someone ever writes a literal value.
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import sys
from pathlib import Path
from typing import Any

import yaml

from agent_discovery import default_root, discover_agents, load_agent_config, warn
from polder_sdk.profile import (
    ENV_PROFILE,
    Profile,
    ProfileError,
    available_profiles,
    load_profile,
)

# Matched against WHOLE underscore-separated segments of a key, never as a substring: "token"
# as a substring also swallows max_tokens and max_new_tokens, and those are exactly the values
# a snapshot exists to record. "key" is deliberately absent: Confluence spaces and Jira
# projects are identified by `key`.
SECRET_SEGMENTS = frozenset({"password", "passwd", "secret", "token", "credential", "credentials"})
# Full key names that are sensitive but do not contain a segment above.
SECRET_KEYS = frozenset({"api_key", "apikey", "webhook_url"})
REDACTED = "<redacted>"


def _is_secret_key(key: str) -> bool:
    lowered = key.lower()
    if lowered in SECRET_KEYS:
        return True
    return any(segment in SECRET_SEGMENTS for segment in lowered.split("_"))


def _redact(value: Any, key: str = "") -> Any:
    """Recursively blank out anything that looks like a credential."""
    if isinstance(value, dict):
        return {k: _redact(v, str(k)) for k, v in value.items()}
    if isinstance(value, list):
        return [_redact(item) for item in value]
    if key and _is_secret_key(key):
        # A ${VAR} placeholder is documentation, not a secret: keep it, it tells the reader
        # which environment variable the machine needs.
        if isinstance(value, str) and value.startswith("${") and value.endswith("}"):
            return value
        if value in ("", None):
            return value
        return REDACTED
    return value


def _display_path(path: Path | None, root: Path) -> str:
    """Path of a configuration file relative to the project root (never an absolute path)."""
    if path is None:
        return "(none)"
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return path.name


def build_snapshot(root: Path, profile: Profile | None, stamp: str) -> dict[str, Any]:
    """Assemble the snapshot document for every discovered agent."""
    document: dict[str, Any] = {
        "snapshot": {
            "generated": stamp,
            "profile": profile.id if profile else "(none)",
            "role": profile.role if profile else "(none)",
            "description": profile.description if profile else "",
            "note": (
                "Effective configuration: the base configuration plus the overlay from "
                "profiles/. Environment variables are NOT resolved, so ${VAR} is still a "
                "placeholder. Secrets are redacted."
            ),
        },
        "sources": {},
        "components": {},
    }
    if profile is not None and profile.runtime:
        document["snapshot"]["runtime"] = _redact(profile.runtime)

    for agent in discover_agents(root):
        config = load_agent_config(root, agent, profile=profile)
        if config.problem:
            warn(f"[snapshot] {agent}: {config.problem}")
        if config.path is None or not config.data:
            continue
        document["sources"][agent] = _display_path(config.path, root)
        document["components"][agent] = _redact(config.data)
    return document


def main() -> int:
    root = default_root()
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument(
        "--profile",
        default="",
        help=(
            f"machine profile ({', '.join(available_profiles()) or 'none found'}). Empty means "
            f"the base configuration without an overlay. Without this flag, an already set "
            f"{ENV_PROFILE} applies."
        ),
    )
    parser.add_argument(
        "--stdout", action="store_true", help="print the snapshot instead of writing it"
    )
    parser.add_argument(
        "--out",
        default="",
        help="explicit target path (default: profiles/snapshots/<profile>-<date>.yaml)",
    )
    args = parser.parse_args()

    profile_id = (args.profile or os.environ.get(ENV_PROFILE, "")).strip()
    profile: Profile | None = None
    if profile_id:
        try:
            profile = load_profile(profile_id)
        except ProfileError as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1

    stamp = dt.date.today().isoformat()
    document = build_snapshot(root, profile, stamp)
    rendered = yaml.safe_dump(
        document, sort_keys=False, allow_unicode=True, default_flow_style=False
    )

    if args.stdout:
        print(rendered)
        return 0

    target = (
        Path(args.out)
        if args.out
        else root / "profiles" / "snapshots" / f"{profile_id or 'base'}-{stamp}.yaml"
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(rendered, encoding="utf-8")
    print(f"[snapshot] {target}")
    print(f"[snapshot] {len(document['components'])} agent(s), profile '{profile_id or '(none)'}'")
    print("[snapshot] commit this file together with a version bump, so the origin of that")
    print("[snapshot] version stays on record.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
