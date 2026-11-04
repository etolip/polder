"""Tests for polder_sdk.env."""

import pytest

from polder_sdk.env import UnresolvedEnvVarError, resolve_env_refs


def test_resolves_nested_references() -> None:
    config = {"smtp": {"user": "${SMTP_USER}", "hosts": ["${HOST_A}", "static"]}, "port": 25}
    env = {"SMTP_USER": "bot", "HOST_A": "mail.example.test"}

    assert resolve_env_refs(config, env) == {
        "smtp": {"user": "bot", "hosts": ["mail.example.test", "static"]},
        "port": 25,
    }


def test_reference_inside_a_longer_string() -> None:
    assert resolve_env_refs("https://${HOST}:8443/v1", {"HOST": "api.example.test"}) == (
        "https://api.example.test:8443/v1"
    )


def test_default_used_when_unset_or_empty() -> None:
    assert resolve_env_refs("${PORT:-587}", {}) == "587"
    assert resolve_env_refs("${PORT:-587}", {"PORT": ""}) == "587"
    assert resolve_env_refs("${PORT:-587}", {"PORT": "2525"}) == "2525"
    assert resolve_env_refs("${EMPTY_OK:-}", {}) == ""


def test_missing_variables_are_all_reported_with_paths() -> None:
    config = {"a": "${ONE}", "b": [{"c": "${TWO}"}]}

    with pytest.raises(UnresolvedEnvVarError) as excinfo:
        resolve_env_refs(config, {})

    assert [(m.name, m.path) for m in excinfo.value.missing] == [("ONE", "a"), ("TWO", "b[0].c")]
    assert "ONE (at a)" in str(excinfo.value)


def test_escape_produces_literal() -> None:
    assert resolve_env_refs("cost: $${NOT_A_VAR}", {}) == "cost: ${NOT_A_VAR}"


def test_non_string_leaves_and_tuples_are_preserved() -> None:
    assert resolve_env_refs((1, None, True, "${X}"), {"X": "y"}) == (1, None, True, "y")


def test_input_is_not_mutated() -> None:
    config = {"k": "${X}"}
    resolve_env_refs(config, {"X": "v"})
    assert config == {"k": "${X}"}


def test_defaults_to_process_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("POLDER_TEST_VALUE", "from-env")
    assert resolve_env_refs("${POLDER_TEST_VALUE}") == "from-env"
