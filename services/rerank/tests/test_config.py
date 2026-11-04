"""Tests for the settings: defaults, platform config section, env precedence, loopback."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError
from pydantic.alias_generators import to_snake

from polder_rerank.config import DEFAULT_MODEL, RerankSettings, get_settings
from polder_sdk.platform_config import load_section

EXAMPLE = Path(__file__).resolve().parents[3] / "polder.example.yaml"


def _write_platform_config(root: Path, text: str) -> None:
    (root / "polder.yaml").write_text(text, encoding="utf-8")


def test_defaults_without_config_file() -> None:
    settings = get_settings()
    assert settings.host == "127.0.0.1"
    assert settings.port == 8004
    assert settings.model_name == DEFAULT_MODEL
    assert settings.top_k_after_rerank == 5
    assert settings.max_length == 512
    assert settings.torch_num_threads == 0


def test_platform_section_uses_camel_case_keys(tmp_path: Path) -> None:
    _write_platform_config(
        tmp_path,
        "rerank:\n  port: 9004\n  modelName: example/other-model\n  topKAfterRerank: 3\n"
        "  maxLength: 256\n  torchNumThreads: 2\n  enabled: false\n",
    )
    settings = get_settings()
    assert settings.port == 9004
    assert settings.model_name == "example/other-model"
    assert settings.top_k_after_rerank == 3
    assert settings.max_length == 256
    assert settings.torch_num_threads == 2


def test_other_sections_are_ignored(tmp_path: Path) -> None:
    _write_platform_config(tmp_path, "fusion:\n  port: 1\n")
    assert get_settings().port == 8004


def test_env_wins_over_platform_config(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _write_platform_config(tmp_path, "rerank:\n  port: 9004\n  modelName: example/from-yaml\n")
    monkeypatch.setenv("POLDER_RERANK_PORT", "9999")
    settings = get_settings()
    assert settings.port == 9999
    assert settings.model_name == "example/from-yaml"


@pytest.mark.parametrize("host", ["127.0.0.1", "127.0.0.2", "::1", "localhost"])
def test_loopback_hosts_are_accepted(host: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("POLDER_RERANK_HOST", host)
    assert get_settings().host == host


@pytest.mark.parametrize("host", ["0.0.0.0", "203.0.113.7", "rerank.example.test", ""])
def test_non_loopback_host_is_rejected(host: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("POLDER_RERANK_HOST", host)
    with pytest.raises(ValidationError, match="loopback"):
        get_settings()


def test_non_loopback_host_in_platform_config_is_rejected(tmp_path: Path) -> None:
    _write_platform_config(tmp_path, "rerank:\n  host: 0.0.0.0\n")
    with pytest.raises(ValidationError, match="loopback"):
        get_settings()


def test_example_section_covers_every_setting() -> None:
    section = load_section("rerank", EXAMPLE)
    # ``enabled`` is read by the API gateway, not by this service.
    values = {to_snake(key): value for key, value in section.items() if key != "enabled"}
    assert set(values) == set(RerankSettings.model_fields)
    # The shipped example must itself be a valid configuration.
    assert RerankSettings(**values).model_name == DEFAULT_MODEL


def test_default_revision_matches_the_model_inventory() -> None:
    """tools/download-models.py fetches this exact commit; the service must load the same one."""
    import yaml

    from polder_rerank.config import DEFAULT_MODEL, DEFAULT_MODEL_REVISION

    inventory = yaml.safe_load(
        (Path(__file__).resolve().parents[3] / "tools" / "models.yaml").read_text(encoding="utf-8")
    )
    entries = [m for m in inventory["models"] if m.get("repo_id") == DEFAULT_MODEL]
    assert [m["revision"] for m in entries] == [DEFAULT_MODEL_REVISION]
