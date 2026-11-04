#!/usr/bin/env python3
"""Bootstrap a Polder checkout on this machine.

Runs the setup steps in order; each one can be skipped, and re-running is cheap
because every step reuses what is already in place::

    python3 tools/setup.py --profile cpu-16gb          # full bootstrap for a profile
    python3 tools/setup.py --extra model --extra ocr   # add optional Python extras
    python3 tools/setup.py --only python,node          # just the toolchains
    python3 tools/setup.py --dry-run --profile strix-halo-128gb

Phases:

    prereqs  check uv (0.9+), Node.js (22.22+ or 24 LTS), and pnpm or Corepack
    python   ``uv sync --all-packages`` plus every ``--extra``
    profile  validate the system profile through polder-sdk and add the extras
             it recommends (``profile.setup.extras``) with a second ``uv sync``
    node     ``pnpm install`` (through ``corepack pnpm`` when pnpm is not on PATH)
    llama    ``tools/setup-llama.py``: download, verify, and unpack llama.cpp
    models   ``tools/download-models.py download --profile <id>``
    ollama   ``tools/setup-ollama.py`` (only with ``--with-ollama``; needs a
             running Ollama daemon)

The llama, models, and ollama phases reach the network (github.com,
huggingface.co, the Ollama registry) to fetch pinned, checksum-verified files.
The services themselves never download anything at runtime.

Without ``--profile`` (or ``POLDER_PROFILE``) the models phase is skipped,
because it would otherwise fetch the weights of every profile.

This script uses the standard library only, so it runs with any Python 3.12+
before the workspace environment exists.
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path

from bootstrap_helpers import resolve_uv

REPO_ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = REPO_ROOT / "tools"
ENV_PROFILE = "POLDER_PROFILE"
ENV_PROFILES_DIR = "POLDER_PROFILES_DIR"

PHASES = ("prereqs", "python", "profile", "node", "llama", "models", "ollama")
UV_MIN = (0, 9)
NODE_MIN = (22, 22)

# Run inside the workspace environment by the profile phase: validate the
# profile and print the extras it recommends, one per line after a marker.
PROFILE_PROBE = """
import sys
from polder_sdk.profile import load_profile, summary_lines
profile = load_profile(sys.argv[1])
for line in summary_lines(profile):
    print(line)
extras = (profile.runtime.get("setup") or {}).get("extras") or []
print("@@extras@@")
for extra in extras:
    print(extra)
"""


def info(message: str) -> None:
    print(f"[setup] {message}", flush=True)


def warn(message: str) -> None:
    print(f"[setup] WARNING: {message}", file=sys.stderr, flush=True)


def err(message: str) -> None:
    print(f"[setup] ERROR: {message}", file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Version checks (pure, unit-testable)
# ---------------------------------------------------------------------------


def parse_version(text: str) -> tuple[int, ...] | None:
    """First dotted version number in ``text`` (``v24.11.0`` -> (24, 11, 0))."""
    match = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", text)
    if not match:
        return None
    return tuple(int(part) for part in match.groups() if part is not None)


def node_problem(version: tuple[int, ...] | None) -> str | None:
    """Why this Node.js version is unsuitable, or None when it is fine."""
    if version is None:
        return "could not read the Node.js version"
    if version[:2] < NODE_MIN:
        return f"Node.js {'.'.join(map(str, version))} is too old; install 24 LTS (or 22.22+)"
    return None


def uv_problem(version: tuple[int, ...] | None) -> str | None:
    if version is None:
        return "could not read the uv version"
    if version[:2] < UV_MIN:
        return f"uv {'.'.join(map(str, version))} is too old; install 0.9 or newer"
    return None


# ---------------------------------------------------------------------------
# Process helpers
# ---------------------------------------------------------------------------


class Runner:
    """Runs (or, with ``dry_run``, prints) commands from the repository root."""

    def __init__(self, *, dry_run: bool) -> None:
        self.dry_run = dry_run

    def run(self, cmd: Sequence[str], *, env: dict[str, str] | None = None) -> int:
        info("$ " + " ".join(cmd))
        if self.dry_run:
            return 0
        try:
            return subprocess.run(list(cmd), cwd=REPO_ROOT, env=env, check=False).returncode
        except OSError as exc:
            err(f"cannot run {cmd[0]}: {exc}")
            return 127

    def capture(self, cmd: Sequence[str]) -> tuple[int, str]:
        try:
            done = subprocess.run(
                list(cmd), cwd=REPO_ROOT, capture_output=True, text=True, check=False, timeout=600
            )
        except (OSError, subprocess.SubprocessError) as exc:
            return 127, str(exc)
        return done.returncode, (done.stdout or "") + (done.stderr or "")


def find_uv() -> str | None:
    """uv via the shared resolver: $POLDER_UV_BIN, PATH, then ~/.local/bin."""
    command = resolve_uv()
    return command[0] if command else None


def tool_version(executable: str) -> tuple[int, ...] | None:
    try:
        done = subprocess.run(
            [executable, "--version"], capture_output=True, text=True, timeout=30, check=False
        )
    except (OSError, subprocess.SubprocessError):
        return None
    return parse_version(done.stdout + done.stderr)


def pnpm_command() -> list[str] | None:
    """``pnpm`` from PATH, else ``corepack pnpm`` (which honors packageManager)."""
    pnpm = shutil.which("pnpm")
    if pnpm:
        return [pnpm]
    corepack = shutil.which("corepack")
    if corepack:
        return [corepack, "pnpm"]
    return None


def profiles_dir() -> Path:
    override = os.environ.get(ENV_PROFILES_DIR, "").strip()
    return Path(override).expanduser() if override else REPO_ROOT / "profiles"


def available_profiles() -> list[str]:
    directory = profiles_dir()
    return sorted(p.stem for p in directory.glob("*.yaml")) if directory.is_dir() else []


# ---------------------------------------------------------------------------
# Phases
# ---------------------------------------------------------------------------


class Setup:
    """The bootstrap state shared by the phases."""

    def __init__(self, args: argparse.Namespace, profile_id: str, phases: Sequence[str]) -> None:
        self.args = args
        self.profile_id = profile_id
        self.phases = tuple(phases)
        self.extras: list[str] = list(dict.fromkeys(args.extra))
        self.runner = Runner(dry_run=args.dry_run)
        self.uv = find_uv()

    def uv_python(self, script: str, *script_args: str) -> list[str]:
        assert self.uv is not None
        return [self.uv, "run", "--no-sync", "python", str(TOOLS_DIR / script), *script_args]

    def phase_prereqs(self) -> bool:
        ok = True
        needs_uv = any(p in self.phases for p in ("python", "profile", "llama", "models", "ollama"))
        if self.uv is None:
            if needs_uv:
                err(
                    "uv not found (POLDER_UV_BIN, PATH, ~/.local/bin). Install it: "
                    "https://docs.astral.sh/uv/getting-started/installation/"
                )
                ok = False
        else:
            problem = uv_problem(tool_version(self.uv))
            if problem:
                err(problem)
                ok = False
            else:
                info(f"uv: {self.uv}")
        if "node" in self.phases:
            node = shutil.which("node")
            if node is None:
                err("Node.js not found. Install Node.js 24 LTS (https://nodejs.org).")
                ok = False
            else:
                version = tool_version(node)
                problem = node_problem(version)
                if problem:
                    err(problem)
                    ok = False
                else:
                    info(f"node: {'.'.join(map(str, version or ()))}")
                    if version and version[0] % 2:
                        warn("odd Node.js majors are not LTS; prefer 24 LTS")
            if pnpm_command() is None:
                err("neither pnpm nor corepack found. Run `corepack enable` (ships with Node 24).")
                ok = False
        return ok

    def _uv_sync(self) -> bool:
        assert self.uv is not None
        cmd = [self.uv, "sync", "--all-packages"]
        for extra in self.extras:
            cmd += ["--extra", extra]
        if self.args.locked:
            cmd.append("--locked")
        return self.runner.run(cmd) == 0

    def phase_python(self) -> bool:
        if self.uv is None:
            err("uv not found")
            return False
        if "pdf-fallback-agpl" in self.extras:
            warn("the pdf-fallback-agpl extra installs AGPL-3.0 code (PyMuPDF)")
        return self._uv_sync()

    def phase_profile(self) -> bool:
        if not self.profile_id:
            info("no profile; skipping profile validation")
            return True
        if self.uv is None:
            err("uv not found")
            return False
        if self.args.dry_run:
            self.runner.run([self.uv, "run", "--no-sync", "python", "-c", "<profile probe>"])
            return True
        rc, output = self.runner.capture(
            [self.uv, "run", "--no-sync", "python", "-c", PROFILE_PROBE, self.profile_id]
        )
        if rc != 0:
            err(f"profile {self.profile_id} failed to load:\n{output.strip()}")
            return False
        summary, _, extras_text = output.partition("@@extras@@")
        for line in summary.strip().splitlines():
            info(line)
        recommended = [e.strip() for e in extras_text.split() if e.strip()]
        missing = [e for e in recommended if e not in self.extras]
        if not missing:
            return True
        if self.args.no_profile_extras:
            warn(f"profile recommends extras {', '.join(missing)}; skipped (--no-profile-extras)")
            return True
        info(f"profile {self.profile_id} recommends extras: {', '.join(missing)}")
        self.extras += missing
        return self._uv_sync()

    def phase_node(self) -> bool:
        pnpm = pnpm_command()
        if pnpm is None:
            err("neither pnpm nor corepack found")
            return False
        cmd = [*pnpm, "install"]
        if self.args.locked:
            cmd.append("--frozen-lockfile")
        return self.runner.run(cmd) == 0

    def phase_llama(self) -> bool:
        if self.uv is None:
            err("uv not found")
            return False
        extra: list[str] = []
        if self.profile_id:
            extra += ["--profile", self.profile_id]
        if self.args.llama_backend:
            extra += ["--backend", self.args.llama_backend]
        if self.args.allow_unpinned:
            extra.append("--allow-unpinned")
        return self.runner.run(self.uv_python("setup-llama.py", *extra)) == 0

    def phase_models(self) -> bool:
        if not self.profile_id:
            warn(
                "no profile: skipping the model download (it would fetch the models of every "
                f"profile). Pass --profile; known: {', '.join(available_profiles()) or '(none)'}"
            )
            return True
        if self.uv is None:
            err("uv not found")
            return False
        extra = ["download", "--profile", self.profile_id]
        for token in self.args.accept_license:
            extra += ["--accept-license", token]
        if self.args.allow_unpinned:
            extra.append("--allow-unpinned")
        return self.runner.run(self.uv_python("download-models.py", *extra)) == 0

    def phase_ollama(self) -> bool:
        if not self.args.with_ollama:
            info("skipping Ollama models (pass --with-ollama; needs a running Ollama daemon)")
            return True
        if self.uv is None:
            err("uv not found")
            return False
        extra: list[str] = []
        if self.profile_id:
            extra += ["--profile", self.profile_id]
        for token in self.args.accept_license:
            extra += ["--accept-license", token]
        return self.runner.run(self.uv_python("setup-ollama.py", *extra)) == 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Bootstrap a Polder checkout: toolchains, dependencies, llama.cpp, models.",
    )
    parser.add_argument(
        "--profile", default=None, help="system profile id (default: POLDER_PROFILE)"
    )
    parser.add_argument(
        "--extra",
        action="append",
        default=[],
        metavar="NAME",
        help="optional dependency extra for uv sync, e.g. model, ocr, local-models (repeatable)",
    )
    parser.add_argument(
        "--no-profile-extras",
        action="store_true",
        help="do not add the extras the profile recommends",
    )
    parser.add_argument(
        "--locked",
        action="store_true",
        help="fail if uv.lock or pnpm-lock.yaml is out of date (--locked, --frozen-lockfile)",
    )
    parser.add_argument("--llama-backend", default=None, help="llama.cpp backend override")
    parser.add_argument(
        "--accept-license",
        action="append",
        default=[],
        metavar="ID",
        help="accept a restricted model license by SPDX id or model name (repeatable)",
    )
    parser.add_argument(
        "--allow-unpinned",
        action="store_true",
        help="allow llama.cpp archives and models without a SHA256 pin (loud warning)",
    )
    parser.add_argument("--with-ollama", action="store_true", help="also pull the Ollama models")
    parser.add_argument(
        "--only",
        default="",
        help=f"comma-separated phases to run (known: {', '.join(PHASES)})",
    )
    for phase in PHASES:
        parser.add_argument(f"--skip-{phase}", action="store_true", help=f"skip the {phase} phase")
    parser.add_argument("--dry-run", action="store_true", help="print the commands, run nothing")
    return parser


def selected_phases(args: argparse.Namespace) -> list[str]:
    only = {item.strip() for item in args.only.split(",") if item.strip()}
    unknown = only - set(PHASES)
    if unknown:
        raise ValueError(f"unknown phase(s) in --only: {', '.join(sorted(unknown))}")
    return [
        phase
        for phase in PHASES
        if (not only or phase in only) and not getattr(args, f"skip_{phase}")
    ]


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")

    args = build_parser().parse_args(argv)
    try:
        phases = selected_phases(args)
    except ValueError as exc:
        err(str(exc))
        return 1

    machine_profile = os.environ.get(ENV_PROFILE, "").strip()
    profile_id = (args.profile or machine_profile).strip()
    if profile_id:
        if profile_id not in available_profiles():
            known = ", ".join(available_profiles()) or "(none)"
            err(f"unknown profile '{profile_id}' in {profiles_dir()}; known: {known}")
            return 1
        if args.profile and machine_profile != profile_id:
            warn(
                f"{ENV_PROFILE} is {machine_profile or 'unset'}; --profile {profile_id} applies to "
                f"this setup run only. Set {ENV_PROFILE}={profile_id} for the services "
                "(see profiles/README.md)."
            )
        os.environ[ENV_PROFILE] = profile_id
        info(f"profile: {profile_id}")

    setup = Setup(args, profile_id, phases)
    info(f"phases: {', '.join(phases) or '(none)'}")
    for phase in phases:
        info(f"--- {phase}")
        if not getattr(setup, f"phase_{phase}")():
            err(f"phase {phase} failed; stopping")
            return 1
    info("done. See docs/deployment.md to run the services.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
