#!/usr/bin/env python3
"""Find (and with ``--apply`` remove) model and runtime files Polder no longer uses.

After a model or llama.cpp upgrade is verified, the old files linger. This
operator tool reports them, and deletes them only with ``--apply`` (asking per
item unless ``-y`` is given)::

    uv run python tools/cleanup-models.py            # dry run: report only
    uv run python tools/cleanup-models.py --apply    # delete, with confirmation
    uv run python tools/cleanup-models.py --apply -y # delete without confirmation

What it looks at:

1. ``models/``: GGUF files that no ``target_path`` in ``tools/models.yaml``
   references.
2. The llama.cpp install directory (``install_dir`` in ``tools/llama.yaml``):
   installs other than the active one recorded in ``active.json``.
3. The Hugging Face cache: only the repositories listed under
   ``superseded.hf`` in ``tools/models.yaml``. The cache can be shared with
   other projects, so nothing else in it is ever touched.
4. Ollama: prints ``ollama rm`` suggestions for ``superseded.ollama`` tags;
   it never runs them.

Never touched: ``data/``, ``exports/``, and virtual environments.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = REPO_ROOT / "models"
MODELS_YAML = REPO_ROOT / "tools" / "models.yaml"
LLAMA_YAML = REPO_ROOT / "tools" / "llama.yaml"


def _load_yaml(path: Path) -> dict[str, Any]:
    try:
        import yaml
    except ImportError:
        print(
            "PyYAML is missing. Run `uv sync --all-packages`, then "
            "`uv run python tools/cleanup-models.py`.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None
    if not path.is_file():
        return {}
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return data if isinstance(data, dict) else {}


def hf_cache_dir() -> Path:
    """The Hugging Face hub cache, resolved like huggingface_hub does."""
    if os.environ.get("HF_HUB_CACHE"):
        return Path(os.environ["HF_HUB_CACHE"])
    if os.environ.get("HF_HOME"):
        return Path(os.environ["HF_HOME"]) / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def dir_size(path: Path) -> int:
    total = 0
    for item in path.rglob("*"):
        try:
            if item.is_file() and not item.is_symlink():
                total += item.stat().st_size
        except OSError:
            continue
    return total


def fmt_gb(nbytes: int) -> str:
    return f"{nbytes / 1e9:6.2f} GB"


def referenced_targets(models: dict[str, Any]) -> set[Path]:
    targets: set[Path] = set()
    for entry in models.get("models") or []:
        raw = str((entry or {}).get("target_path") or "").strip()
        if raw:
            path = Path(raw).expanduser()
            targets.add((path if path.is_absolute() else REPO_ROOT / path).resolve())
    return targets


def orphan_ggufs(models: dict[str, Any], models_dir: Path = MODELS_DIR) -> list[Path]:
    if not models_dir.is_dir():
        return []
    referenced = referenced_targets(models)
    return sorted(p for p in models_dir.glob("*.gguf") if p.resolve() not in referenced)


def old_llama_installs(llama: dict[str, Any]) -> list[Path]:
    raw = Path(str(llama.get("install_dir") or "runtime/llama.cpp")).expanduser()
    root = raw if raw.is_absolute() else REPO_ROOT / raw
    if not root.is_dir():
        return []
    try:
        active = json.loads((root / "active.json").read_text(encoding="utf-8")).get("dir")
    except (OSError, ValueError, AttributeError):
        print(f"  ({root / 'active.json'} missing; not judging installs without it)")
        return []
    return sorted(
        d for d in root.iterdir() if d.is_dir() and not d.is_symlink() and d.name != active
    )


def superseded_hf_dirs(models: dict[str, Any]) -> list[Path]:
    cache = hf_cache_dir()
    superseded = (models.get("superseded") or {}).get("hf") or []
    hits = [cache / ("models--" + str(repo).replace("/", "--")) for repo in superseded]
    return [d for d in hits if d.is_dir()]


def confirm(prompt: str) -> bool:
    return input(f"{prompt} [y/N] ").strip().lower() in ("y", "yes")


def remove(path: Path, *, apply: bool, assume_yes: bool) -> None:
    if not apply:
        return
    if not assume_yes and not confirm(f"  delete {path}?"):
        print(f"  [skip] {path}")
        return
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink()
    print(f"  [deleted] {path}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Report (and with --apply remove) model and runtime files no longer used.",
    )
    parser.add_argument("--apply", action="store_true", help="delete (default: dry run)")
    parser.add_argument("-y", "--yes", action="store_true", help="skip per-item confirmation")
    args = parser.parse_args(argv)

    models = _load_yaml(MODELS_YAML)
    llama = _load_yaml(LLAMA_YAML)
    print(
        f"[cleanup] mode: {'APPLY' if args.apply else 'DRY RUN (nothing is deleted; use --apply)'}"
    )

    print("\n[1] models/: GGUF files without an entry in tools/models.yaml")
    orphans = orphan_ggufs(models)
    if not orphans:
        print("  (none)")
    for path in orphans:
        print(f"  {fmt_gb(path.stat().st_size)}  {path}")
        remove(path, apply=args.apply, assume_yes=args.yes)

    print("\n[2] llama.cpp installs other than the active one")
    installs = old_llama_installs(llama)
    if not installs:
        print("  (none)")
    for path in installs:
        print(f"  {fmt_gb(dir_size(path))}  {path}")
        remove(path, apply=args.apply, assume_yes=args.yes)

    print(f"\n[3] Hugging Face cache ({hf_cache_dir()}): superseded.hf repositories")
    hf_dirs = superseded_hf_dirs(models)
    if not hf_dirs:
        print("  (none)")
    for path in hf_dirs:
        print(f"  {fmt_gb(dir_size(path))}  {path.name}")
        remove(path, apply=args.apply, assume_yes=args.yes)

    print("\n[4] Ollama: suggestions only, never run here")
    tags = (models.get("superseded") or {}).get("ollama") or []
    if not tags:
        print("  (none)")
    for tag in tags:
        print(f"  ollama rm {tag}")
    if tags:
        print("  Check first that no agent config or profile still references the tag.")

    if not args.apply:
        print("\n[cleanup] dry run done. Re-run with --apply to delete.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
