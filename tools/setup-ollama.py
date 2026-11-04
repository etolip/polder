#!/usr/bin/env python3
"""Pull the Ollama models the agents use on this machine.

The filesystem agent classifies documents into domains with a local Ollama
model (``classifier.backend: ollama``), and the agents can run an optional
vision-model OCR pass through Ollama. This operator tool reads the agents'
configurations the way the agents do (``config.yaml`` if present, otherwise
``config.example.yaml``, then the active system profile's overlay), collects
the Ollama models they will actually call, and pulls the missing ones into the
local Ollama daemon::

    uv run python tools/setup-ollama.py                      # pull what is missing
    uv run python tools/setup-ollama.py --profile cpu-16gb   # as that profile configures it
    uv run python tools/setup-ollama.py --dry-run            # report only
    uv run python tools/setup-ollama.py --model qwen3:4b     # pull one tag explicitly

Collected models: the filesystem classifier model when its backend is ollama,
and each ``vlm_model`` whose ``vlm_enabled`` is true (filesystem
``parsers.ocr``, confluence ``ocr``, jira ``media``).

Licenses: each model is looked up in ``tools/models.yaml``. A restricted license
(``license_warning``) is refused unless ``--accept-license`` names it; a model
that is not listed there is pulled with a warning to check its license.

Installing and starting Ollama itself is up to the operator
(https://ollama.com). Keep it bound to loopback (``OLLAMA_HOST=127.0.0.1``).
This tool talks to the daemon over its HTTP API only, so the ``ollama`` CLI does
not need to be on PATH.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = REPO_ROOT / "tools"
DEFAULT_HOST = "http://127.0.0.1:11434"
LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost"})

# (agent, path to the vlm_enabled/vlm_model/vlm_host keys) per agent config.
VLM_SECTIONS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("filesystem", ("parsers", "ocr")),
    ("confluence", ("ocr",)),
    ("jira", ("media",)),
)


@dataclass(frozen=True)
class Wanted:
    """One Ollama model a component will call."""

    model: str
    host: str
    purpose: str


def info(message: str) -> None:
    print(f"[setup-ollama] {message}", flush=True)


def warn(message: str) -> None:
    print(f"[setup-ollama] WARNING: {message}", file=sys.stderr, flush=True)


def err(message: str) -> None:
    print(f"[setup-ollama] ERROR: {message}", file=sys.stderr, flush=True)


def _load_download_models() -> ModuleType:
    """Import tools/download-models.py (hyphenated, so not importable by name)."""
    spec = importlib.util.spec_from_file_location(
        "download_models", TOOLS_DIR / "download-models.py"
    )
    if spec is None or spec.loader is None:
        raise ImportError("cannot load tools/download-models.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules.setdefault(spec.name, module)
    spec.loader.exec_module(module)
    return module


def agent_config(root: Path, agent: str) -> dict[str, Any] | None:
    """The agent's config with the active profile overlay, or None if absent."""
    import yaml

    from polder_sdk.profile import apply_overlay

    directory = root / "agents" / agent
    for name in ("config.yaml", "config.example.yaml"):
        path = directory / name
        if path.is_file():
            raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
            merged = apply_overlay(raw, agent)
            return merged if isinstance(merged, dict) else None
    return None


def _section(config: dict[str, Any], path: tuple[str, ...]) -> dict[str, Any]:
    node: Any = config
    for key in path:
        node = node.get(key) if isinstance(node, dict) else None
    return node if isinstance(node, dict) else {}


def wanted_models(configs: dict[str, dict[str, Any]]) -> list[Wanted]:
    """Ollama models the given agent configs will call, deduplicated."""
    found: list[Wanted] = []
    filesystem = configs.get("filesystem") or {}
    classifier = _section(filesystem, ("classifier",))
    if classifier.get("backend") == "ollama" and classifier.get("model"):
        found.append(
            Wanted(
                model=str(classifier["model"]),
                host=str(classifier.get("ollama_host") or DEFAULT_HOST),
                purpose="filesystem classifier",
            )
        )
    for agent, path in VLM_SECTIONS:
        section = _section(configs.get(agent) or {}, path)
        if section.get("vlm_enabled") and section.get("vlm_model"):
            found.append(
                Wanted(
                    model=str(section["vlm_model"]),
                    host=str(section.get("vlm_host") or DEFAULT_HOST),
                    purpose=f"{agent} vision OCR",
                )
            )
    unique: dict[tuple[str, str], Wanted] = {}
    for item in found:
        unique.setdefault((item.model, item.host.rstrip("/")), item)
    return list(unique.values())


def is_loopback(host_url: str) -> bool:
    return (urllib.parse.urlparse(host_url).hostname or "") in LOOPBACK_HOSTS


def installed_models(host: str, timeout: float = 10.0) -> list[str] | None:
    """Installed model tags via GET /api/tags, or None when unreachable."""
    try:
        with urllib.request.urlopen(host.rstrip("/") + "/api/tags", timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, OSError, ValueError):
        return None
    return [str(m.get("name", "")) for m in data.get("models") or []]


def model_present(model: str, names: list[str]) -> bool:
    """Exact tag match; a bare name matches its ``:latest`` tag."""
    wanted = model if ":" in model else f"{model}:latest"
    return any(name in (model, wanted) for name in names)


def pull_model(host: str, model: str, timeout: float = 120.0) -> bool:
    """Pull ``model`` via POST /api/pull, streaming progress."""
    url = host.rstrip("/") + "/api/pull"
    payload = json.dumps({"model": model, "name": model, "stream": True}).encode("utf-8")
    request = urllib.request.Request(
        url, data=payload, method="POST", headers={"Content-Type": "application/json"}
    )
    last_status = ""
    last_pct = -100
    progress_line = False
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:
            for raw in resp:
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    event = json.loads(raw.decode("utf-8"))
                except ValueError:
                    continue
                if "error" in event:
                    if progress_line:
                        print()
                    err(f"pull reported: {event['error']}")
                    return False
                status = str(event.get("status", ""))
                if status != last_status:
                    if progress_line:
                        print()
                        progress_line = False
                    info(status)
                    last_status, last_pct = status, -100
                total, completed = event.get("total"), event.get("completed")
                if isinstance(total, int) and total > 0 and isinstance(completed, int):
                    pct = completed * 100 // total
                    if pct >= last_pct + 2 or pct >= 100:
                        print(f"\r[setup-ollama]   {pct:3d}%  {completed / 1e9:6.2f} GB", end="")
                        last_pct, progress_line = pct, True
    except (urllib.error.URLError, OSError) as exc:
        if progress_line:
            print()
        err(f"pull request to {url} failed: {exc}")
        return False
    if progress_line:
        print()
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Pull the Ollama models the agents use on this machine.",
    )
    parser.add_argument("--profile", default=None, help="system profile (default: POLDER_PROFILE)")
    parser.add_argument("--model", action="append", default=[], help="pull this tag (repeatable)")
    parser.add_argument("--host", default=None, help=f"Ollama base URL (default: {DEFAULT_HOST})")
    parser.add_argument(
        "--accept-license",
        action="append",
        default=[],
        metavar="ID",
        help="accept a restricted license by SPDX id or model name (repeatable)",
    )
    parser.add_argument("--dry-run", action="store_true", help="report, do not pull")
    parser.add_argument("--force", action="store_true", help="pull even if already present")
    args = parser.parse_args(argv)

    if args.profile:
        os.environ["POLDER_PROFILE"] = args.profile
    try:
        download_models = _load_download_models()
        inventory = {
            entry.repo_id: entry
            for entry in download_models.load_entries(TOOLS_DIR / "models.yaml")
            if entry.kind == "ollama"
        }
        if args.model:
            wanted = [Wanted(m, args.host or DEFAULT_HOST, "--model") for m in args.model]
        else:
            configs = {
                agent: config
                for agent in ("filesystem", "confluence", "jira")
                if (config := agent_config(REPO_ROOT, agent)) is not None
            }
            wanted = wanted_models(configs)
    except ImportError as exc:
        err(f"{exc}. Run `uv sync --all-packages`, then `uv run python tools/setup-ollama.py`.")
        return 1
    except (ValueError, RuntimeError) as exc:
        err(str(exc))
        return 1

    profile = os.environ.get("POLDER_PROFILE", "").strip() or "(none)"
    if not wanted:
        info(f"no component uses an Ollama model with profile {profile}; nothing to pull")
        return 0

    refused = 0
    for item in wanted:
        entry = inventory.get(item.model)
        if entry is None:
            warn(
                f"{item.model} ({item.purpose}) is not listed in tools/models.yaml; "
                f"check its license at https://ollama.com/library/{item.model} before use"
            )
            continue
        for line in download_models.license_lines(entry):
            info(f"license: {line}")
        if not download_models.license_accepted(entry, args.accept_license):
            err(download_models.license_refusal_message(entry))
            refused += 1
    if refused:
        err("nothing was pulled.")
        return 2

    rc = 0
    for item in wanted:
        host = args.host or item.host
        info(f"{item.purpose}: {item.model} via {host} (profile {profile})")
        if not is_loopback(host):
            warn(f"{host} is not a loopback address; Polder expects Ollama on 127.0.0.1")
        names = installed_models(host)
        if names is None:
            err(
                f"Ollama is not reachable at {host}. Install it from https://ollama.com and "
                "start it (`ollama serve`), then re-run."
            )
            rc = 1
            continue
        if model_present(item.model, names) and not args.force:
            info(f"{item.model} already present")
            continue
        if args.dry_run:
            info(f"dry run: would pull {item.model}")
            continue
        info(f"pulling {item.model}; this can take a while")
        if not pull_model(host, item.model) or not model_present(
            item.model, installed_models(host) or []
        ):
            err(f"{item.model} is not present after the pull; check the tag")
            rc = 1
            continue
        info(f"{item.model} ready")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
