"""Tests for tools/download-models.py: license gating and checksum verification.

Offline: the HTTP fetch is replaced; files live in tmp_path.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
import textwrap
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parent.parent


def _load():
    spec = importlib.util.spec_from_file_location(
        "download_models", TOOLS_DIR / "download-models.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses resolve annotations through it
    spec.loader.exec_module(module)
    return module


dm = _load()

# Only used to resolve relative target paths; never written to.
ROOT = Path("/nonexistent-polder-root")
PAYLOAD = b"GGUF test payload"
PAYLOAD_SHA = hashlib.sha256(PAYLOAD).hexdigest()


def _entry(**overrides):
    raw = {
        "name": "tiny",
        "kind": "gguf",
        "repo_id": "example/tiny-gguf",
        "filename": "tiny.gguf",
        "target_path": "models/tiny.gguf",
        "sha256": PAYLOAD_SHA,
        "license": "Apache-2.0",
    }
    raw.update(overrides)
    return raw


def _restricted(**overrides):
    fields = {
        "name": "nc-model",
        "license": "CC-BY-NC-4.0",
        "license_warning": "Non-commercial use only.",
        **overrides,
    }
    return dm.parse_entry(_entry(**fields), ROOT)


# ---------------------------------------------------------------------------
# License gating
# ---------------------------------------------------------------------------


def test_unrestricted_model_needs_no_acceptance():
    entry = dm.parse_entry(_entry(), ROOT)
    assert not entry.restricted
    assert dm.license_accepted(entry, [])


def test_restricted_model_is_refused_without_acceptance():
    entry = _restricted()
    assert entry.restricted
    assert not dm.license_accepted(entry, [])
    assert dm.refused_by_license([entry], []) == [entry]


def test_restricted_model_accepted_by_license_id_case_insensitive():
    assert dm.license_accepted(_restricted(), ["cc-by-nc-4.0"])


def test_restricted_model_accepted_by_name():
    assert dm.license_accepted(_restricted(), ["nc-model"])


def test_accepting_another_license_does_not_help():
    assert not dm.license_accepted(_restricted(), ["Apache-2.0", "other-model"])


def test_other_is_not_an_acceptance_token():
    entry = _restricted(license="other")
    assert not dm.license_accepted(entry, ["other"])
    assert dm.license_accepted(entry, ["nc-model"])
    assert "--accept-license nc-model" in dm.license_refusal_message(entry)


def test_license_is_required():
    raw = _entry()
    del raw["license"]
    with pytest.raises(dm.ModelConfigError, match="license"):
        dm.parse_entry(raw, ROOT)


def test_download_refuses_everything_before_fetching(monkeypatch, capsys):
    free = dm.parse_entry(_entry(name="free"), ROOT)
    restricted = _restricted()

    def must_not_run(*_args, **_kwargs):
        raise AssertionError("nothing may be downloaded while a license is refused")

    monkeypatch.setattr(dm, "download_gguf", must_not_run)
    rc = dm.cmd_download([free, restricted], accepted=[], allow_unpinned=False)

    assert rc == 2
    err = capsys.readouterr().err
    assert "nc-model" in err
    assert "--accept-license CC-BY-NC-4.0" in err


def test_main_download_with_acceptance_proceeds(tmp_path, monkeypatch):
    config = tmp_path / "models.yaml"
    config.write_text(
        textwrap.dedent(
            f"""
            models:
              - name: nc-model
                kind: gguf
                repo_id: example/nc
                filename: nc.gguf
                target_path: {tmp_path / "nc.gguf"}
                sha256: "{PAYLOAD_SHA}"
                license: CC-BY-NC-4.0
                license_warning: "Non-commercial use only."
            """
        ),
        encoding="utf-8",
    )
    calls = []
    monkeypatch.setattr(dm, "download_gguf", lambda entry, **_: calls.append(entry.name) or True)

    assert dm.main(["download", "--config", str(config)]) == 2
    assert calls == []
    assert dm.main(["download", "--config", str(config), "--accept-license", "CC-BY-NC-4.0"]) == 0
    assert calls == ["nc-model"]


def test_committed_inventory_declares_licenses():
    entries = dm.load_entries(TOOLS_DIR / "models.yaml")
    assert entries
    for entry in entries:
        assert entry.license, entry.name
        if entry.kind == "gguf":
            assert entry.sha256, f"{entry.name}: gguf entries must be pinned"
            assert entry.revision, f"{entry.name}: gguf entries must pin a revision"


# ---------------------------------------------------------------------------
# Checksum verification
# ---------------------------------------------------------------------------


def _gguf(tmp_path, **overrides):
    return dm.parse_entry(_entry(**overrides), tmp_path)


def _fake_fetch(payload: bytes):
    def fetch(url, dest):
        assert url.startswith("https://huggingface.co/")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(payload)

    return fetch


def test_matching_download_is_moved_into_place(tmp_path, monkeypatch):
    entry = _gguf(tmp_path)
    monkeypatch.setattr(dm, "_fetch", _fake_fetch(PAYLOAD))

    assert dm.download_gguf(entry, allow_unpinned=False)
    assert entry.target_path.read_bytes() == PAYLOAD
    assert not entry.target_path.with_name("tiny.gguf.part").exists()


def test_mismatching_download_is_deleted(tmp_path, monkeypatch, capsys):
    entry = _gguf(tmp_path)
    monkeypatch.setattr(dm, "_fetch", _fake_fetch(b"tampered"))

    assert not dm.download_gguf(entry, allow_unpinned=False)
    assert not entry.target_path.exists()
    assert not entry.target_path.with_name("tiny.gguf.part").exists()
    assert "MISMATCH" in capsys.readouterr().err


def test_unpinned_download_is_refused_without_flag(tmp_path, monkeypatch):
    entry = _gguf(tmp_path, sha256=None)

    def must_not_fetch(*_args):
        raise AssertionError("an unpinned file must not be fetched without --allow-unpinned")

    monkeypatch.setattr(dm, "_fetch", must_not_fetch)
    assert not dm.download_gguf(entry, allow_unpinned=False)


def test_unpinned_download_with_flag_warns(tmp_path, monkeypatch, capsys):
    entry = _gguf(tmp_path, sha256=None)
    monkeypatch.setattr(dm, "_fetch", _fake_fetch(PAYLOAD))

    assert dm.download_gguf(entry, allow_unpinned=True)
    err = capsys.readouterr().err
    assert "UNVERIFIED" in err
    assert PAYLOAD_SHA in err


def test_verified_file_is_not_downloaded_again(tmp_path, monkeypatch):
    entry = _gguf(tmp_path)
    entry.target_path.parent.mkdir(parents=True)
    entry.target_path.write_bytes(PAYLOAD)
    monkeypatch.setattr(dm, "_fetch", lambda *_: pytest.fail("must not re-download"))
    assert dm.download_gguf(entry, allow_unpinned=False)


def test_verify_fails_on_mismatch_missing_and_unpinned(tmp_path):
    good = _gguf(tmp_path, name="good", target_path="models/good.gguf")
    bad = _gguf(tmp_path, name="bad", target_path="models/bad.gguf")
    missing = _gguf(tmp_path, name="missing", target_path="models/missing.gguf")
    unpinned = _gguf(tmp_path, name="unpinned", target_path="models/unpinned.gguf", sha256=None)
    for entry, data in ((good, PAYLOAD), (bad, b"changed one byte"), (unpinned, PAYLOAD)):
        entry.target_path.parent.mkdir(parents=True, exist_ok=True)
        entry.target_path.write_bytes(data)

    assert dm.cmd_verify([good]) == 0
    for entry in (bad, missing, unpinned):
        assert dm.cmd_verify([entry]) == 1, entry.name


def test_invalid_pin_is_rejected():
    with pytest.raises(dm.ModelConfigError, match="64 hex"):
        dm.parse_entry(_entry(sha256="1234"), ROOT)


def test_only_selects_exact_names(tmp_path):
    entries = [_gguf(tmp_path, name="a"), _gguf(tmp_path, name="b")]
    assert [e.name for e in dm.select_entries(entries, "", ["b"])] == ["b"]
    with pytest.raises(dm.ModelConfigError, match="unknown"):
        dm.select_entries(entries, "", ["c"])
