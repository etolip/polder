"""Tests for tools/setup-llama.py: pin validation, checksum verification, safe extraction.

Offline: archives are built in tmp_path and the download function is replaced.
"""

from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import os
import sys
import tarfile
import zipfile
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parent.parent


def _load():
    spec = importlib.util.spec_from_file_location("setup_llama", TOOLS_DIR / "setup-llama.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses resolve annotations through it
    spec.loader.exec_module(module)
    return module


setup_llama = _load()

ASSET_NAME = "llama-b1-bin-ubuntu-x64.tar.gz"


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _tar(path: Path, members: dict[str, bytes]) -> Path:
    with tarfile.open(path, "w:gz") as tf:
        for name, data in members.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o755
            tf.addfile(info, io.BytesIO(data))
    return path


def _release(tmp_path: Path) -> Path:
    return _tar(
        tmp_path / ASSET_NAME,
        {"llama-b1/llama-server": b"#!/bin/sh\n", "llama-b1/LICENSE": b"MIT\n"},
    )


def _config(tmp_path: Path, sha256: str | None) -> object:
    asset = setup_llama.Asset(
        os="linux", arch="x86_64", backend="cpu", name=ASSET_NAME, sha256=sha256
    )
    return setup_llama.LlamaConfig(
        version="b1",
        url_template="https://github.com/ggml-org/llama.cpp/releases/download/{version}/{name}",
        install_dir=tmp_path / "runtime",
        assets=(asset,),
    )


# ---------------------------------------------------------------------------
# verify_checksum
# ---------------------------------------------------------------------------


def test_matching_pin_passes(tmp_path):
    archive = _release(tmp_path)
    assert setup_llama.verify_checksum(archive, _sha(archive), allow_unpinned=False) == _sha(
        archive
    )


def test_pin_comparison_ignores_case(tmp_path):
    archive = _release(tmp_path)
    setup_llama.verify_checksum(archive, _sha(archive).upper(), allow_unpinned=False)


def test_mismatch_is_refused(tmp_path):
    archive = _release(tmp_path)
    with pytest.raises(setup_llama.ChecksumMismatchError, match="mismatch"):
        setup_llama.verify_checksum(archive, "0" * 64, allow_unpinned=False)


def test_mismatch_is_refused_even_with_allow_unpinned(tmp_path):
    archive = _release(tmp_path)
    with pytest.raises(setup_llama.ChecksumMismatchError):
        setup_llama.verify_checksum(archive, "0" * 64, allow_unpinned=True)


def test_unpinned_is_refused_by_default(tmp_path):
    archive = _release(tmp_path)
    with pytest.raises(setup_llama.UnpinnedArchiveError, match="--allow-unpinned"):
        setup_llama.verify_checksum(archive, None, allow_unpinned=False)


def test_unpinned_with_flag_warns_loudly(tmp_path, capsys):
    archive = _release(tmp_path)
    actual = setup_llama.verify_checksum(archive, None, allow_unpinned=True)
    err = capsys.readouterr().err
    assert "UNVERIFIED" in err
    assert actual in err


# ---------------------------------------------------------------------------
# llama.yaml
# ---------------------------------------------------------------------------


def test_invented_looking_hash_is_rejected(tmp_path):
    path = tmp_path / "llama.yaml"
    path.write_text(
        "version: b1\nurl_template: https://github.com/x/{version}/{name}\n"
        "assets:\n  - {os: linux, arch: x86_64, backend: cpu, name: a.tar.gz, sha256: abc123}\n",
        encoding="utf-8",
    )
    with pytest.raises(setup_llama.LlamaSetupError, match="64 hex"):
        setup_llama.load_config(path, root=tmp_path)


def test_null_pin_is_parsed_as_unpinned(tmp_path):
    path = tmp_path / "llama.yaml"
    path.write_text(
        "version: b1\nurl_template: https://github.com/x/{version}/{name}\n"
        "assets:\n  - {os: linux, arch: x86_64, backend: cpu, name: a.tar.gz, sha256: null}\n",
        encoding="utf-8",
    )
    assert setup_llama.load_config(path, root=tmp_path).assets[0].sha256 is None


def test_committed_llama_yaml_is_consistent():
    config = setup_llama.load_config(TOOLS_DIR / "llama.yaml")
    assert config.url_template.startswith("https://github.com/")
    for asset in config.assets:
        assert config.version in asset.name
        setup_llama.check_url(config.url_for(asset))
    keys = [(a.os, a.arch, a.backend) for a in config.assets]
    assert len(keys) == len(set(keys)), "duplicate os/arch/backend entry"


def test_select_asset_names_the_available_backends(tmp_path):
    config = _config(tmp_path, None)
    with pytest.raises(setup_llama.LlamaSetupError, match="cpu"):
        setup_llama.select_asset(config, "linux", "x86_64", "vulkan")


def test_downloads_only_from_github_over_https():
    setup_llama.check_url("https://github.com/ggml-org/llama.cpp/releases/download/b1/a.zip")
    for url in ("http://github.com/a.zip", "https://example.com/a.zip"):
        with pytest.raises(setup_llama.LlamaSetupError):
            setup_llama.check_url(url)


# ---------------------------------------------------------------------------
# install
# ---------------------------------------------------------------------------


def test_install_from_archive_verifies_then_activates(tmp_path):
    archive = _release(tmp_path)
    config = _config(tmp_path, _sha(archive))

    server = setup_llama.install(config, config.assets[0], archive=archive)

    assert server.name == "llama-server"
    root = config.install_dir
    active = json.loads((root / "active.json").read_text(encoding="utf-8"))
    assert active["sha256"] == _sha(archive)
    assert active["pinned"] is True
    assert (root / active["dir"] / active["server"]) == server
    if os.name != "nt":
        assert (root / "current" / "llama-server").is_file()


def test_mismatch_extracts_nothing(tmp_path):
    archive = _release(tmp_path)
    config = _config(tmp_path, "f" * 64)

    with pytest.raises(setup_llama.ChecksumMismatchError):
        setup_llama.install(config, config.assets[0], archive=archive)

    root = config.install_dir
    assert not (root / "b1-linux-x86_64-cpu").exists()
    assert not (root / "active.json").exists()
    assert archive.is_file(), "a local archive is left for the operator to inspect"


def test_tampered_download_is_discarded(tmp_path, monkeypatch):
    good = _release(tmp_path)
    config = _config(tmp_path, _sha(good))

    def fake_download(url, dest, expected_size=None):
        dest.write_bytes(b"not the release")

    monkeypatch.setattr(setup_llama, "download", fake_download)
    with pytest.raises(setup_llama.ChecksumMismatchError):
        setup_llama.install(config, config.assets[0])

    leftovers = list(config.install_dir.iterdir())
    assert leftovers == [], f"nothing may remain after a failed verification: {leftovers}"


def test_verified_install_is_reused(tmp_path, monkeypatch):
    archive = _release(tmp_path)
    config = _config(tmp_path, _sha(archive))
    setup_llama.install(config, config.assets[0], archive=archive)

    def no_download(*_args, **_kwargs):
        raise AssertionError("a verified install must not be downloaded again")

    monkeypatch.setattr(setup_llama, "download", no_download)
    server = setup_llama.install(config, config.assets[0])
    assert server.is_file()


def test_unpinned_install_needs_the_flag(tmp_path):
    archive = _release(tmp_path)
    config = _config(tmp_path, None)
    with pytest.raises(setup_llama.UnpinnedArchiveError):
        setup_llama.install(config, config.assets[0], archive=archive)

    server = setup_llama.install(config, config.assets[0], archive=archive, allow_unpinned=True)
    active = json.loads((config.install_dir / "active.json").read_text(encoding="utf-8"))
    assert server.is_file()
    assert active["pinned"] is False


# ---------------------------------------------------------------------------
# safe_extract
# ---------------------------------------------------------------------------


def test_zip_path_traversal_is_rejected(tmp_path):
    archive = tmp_path / "evil.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("../escape.txt", "x")
    with pytest.raises(setup_llama.LlamaSetupError, match="unsafe"):
        setup_llama.safe_extract(archive, tmp_path / "out")
    assert not (tmp_path / "escape.txt").exists()


def test_tar_path_traversal_is_rejected(tmp_path):
    archive = _tar(tmp_path / "evil.tar.gz", {"../escape.txt": b"x"})
    with pytest.raises(setup_llama.LlamaSetupError, match="unsafe"):
        setup_llama.safe_extract(archive, tmp_path / "out")
    assert not (tmp_path / "escape.txt").exists()


def test_cpu_request_uses_the_metal_build_on_apple_silicon():
    """macOS arm64 only ships a Metal build; it runs CPU-only too, so a cpu profile uses it."""
    config = setup_llama.load_config(TOOLS_DIR / "llama.yaml")
    asset = setup_llama.select_asset(config, "macos", "arm64", "cpu")
    assert asset.backend == "metal"


def test_explicit_gpu_backend_never_falls_back():
    config = setup_llama.load_config(TOOLS_DIR / "llama.yaml")
    with pytest.raises(setup_llama.LlamaSetupError, match="vulkan"):
        setup_llama.select_asset(config, "macos", "arm64", "vulkan")
