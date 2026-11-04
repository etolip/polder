"""Unit tests for machine profiles (polder_sdk.profile).

Every test writes its own profile YAML to tmp_path and points the module at
it via POLDER_PROFILES_DIR, with no dependency on the profiles/ committed in
the repo, so these stay green while those files evolve. Run with:

    uv run pytest packages/sdk/tests/test_profile.py -q
"""

from __future__ import annotations

import textwrap

import pytest
import yaml

from polder_sdk import profile as profile_mod
from polder_sdk.profile import (
    Profile,
    ProfileError,
    ProfileKeyError,
    apply_overlay,
    available_profiles,
    load_profile,
    summary_lines,
)

BASE = {
    "classifier": {
        "backend": "ollama",
        "model": "qwen3.5:4b",
        "max_concurrent_classify": 1,
        "categories": ["ENVIRONMENT", "WASTE"],
    },
    "embeddings": {"service_url": "http://127.0.0.1:8010", "device": "auto"},
    "pipeline": {"run_on_startup": True},
}


@pytest.fixture(autouse=True)
def _isolate(monkeypatch, tmp_path):
    """Point the loader at a temp profiles dir and clear process state."""
    monkeypatch.setenv("POLDER_PROFILES_DIR", str(tmp_path))
    monkeypatch.delenv("POLDER_PROFILE", raising=False)
    monkeypatch.delenv("POLDER_PROFILE_STRICT", raising=False)
    profile_mod._LOGGED.clear()
    return tmp_path


def _write(tmp_path, name: str, body: str) -> None:
    (tmp_path / f"{name}.yaml").write_text(textwrap.dedent(body), encoding="utf-8")


def _valid(tmp_path, name: str = "strix-halo-128gb", components: dict | None = None) -> None:
    """Write a minimal valid profile. Built from a dict, not a text template:
    interpolating a YAML block into a textwrap.dedent'ed f-string silently
    destroys the common-prefix calculation."""
    document = {
        "profile": {"id": name, "role": "ingest", "description": "Test machine"},
        "components": components or {},
    }
    (tmp_path / f"{name}.yaml").write_text(
        yaml.safe_dump(document, sort_keys=False), encoding="utf-8"
    )


# ---------------------------------------------------------------------------
# No profile active == behavior without profiles, exactly
# ---------------------------------------------------------------------------


def test_no_profile_returns_base_object_untouched():
    """The single most important guarantee: profiles are additive."""
    raw = {"a": {"b": 1}}
    assert apply_overlay(raw, "confluence-agent") is raw


def test_none_input_passes_through():
    assert apply_overlay(None, "confluence-agent") is None


def test_unknown_component_leaves_config_untouched(tmp_path, monkeypatch):
    _valid(tmp_path, "strix-halo-128gb", {"jira-agent": {"embeddings": {"device": "cpu"}}})
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")
    raw = {"embeddings": {"device": "auto"}}
    assert apply_overlay(raw, "confluence-agent") is raw


# ---------------------------------------------------------------------------
# Merge behavior
# ---------------------------------------------------------------------------


def test_overlay_overrides_nested_scalars(tmp_path, monkeypatch):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              model: "qwen3.6:27b"
              max_concurrent_classify: 6
            embeddings:
              service_url: ""
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    merged = apply_overlay(BASE, "legislation-agent")

    assert merged["classifier"]["model"] == "qwen3.6:27b"
    assert merged["classifier"]["max_concurrent_classify"] == 6
    assert merged["embeddings"]["service_url"] == ""
    # Untouched keys survive the merge.
    assert merged["classifier"]["backend"] == "ollama"
    assert merged["pipeline"]["run_on_startup"] is True


def test_base_config_is_not_mutated(tmp_path, monkeypatch):
    """A second component load must not see the first one's overlay."""
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              model: "qwen3.6:27b"
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    apply_overlay(BASE, "legislation-agent")

    assert BASE["classifier"]["model"] == "qwen3.5:4b"


def test_lists_are_replaced_not_merged(tmp_path, monkeypatch):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              categories: ["ONLY_THIS"]
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    merged = apply_overlay(BASE, "legislation-agent")

    assert merged["classifier"]["categories"] == ["ONLY_THIS"]


def test_empty_string_override_is_applied(tmp_path, monkeypatch):
    """Emptying service_url is how an ingest machine opts out of :8010."""
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            embeddings:
              service_url: ""
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    merged = apply_overlay(BASE, "legislation-agent")

    assert merged["embeddings"]["service_url"] == ""


# ---------------------------------------------------------------------------
# The guardrail: an unknown key is a hard error, never a silent no-op
# ---------------------------------------------------------------------------


def test_unknown_key_raises(tmp_path, monkeypatch):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              max_concurrent_classifi: 6
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    with pytest.raises(ProfileKeyError) as exc:
        apply_overlay(BASE, "legislation-agent")
    assert "classifier.max_concurrent_classifi" in str(exc.value)


def test_unknown_top_level_key_raises(tmp_path, monkeypatch):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifierr:
              model: x
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    with pytest.raises(ProfileKeyError):
        apply_overlay(BASE, "legislation-agent")


def test_mapping_over_scalar_raises(tmp_path, monkeypatch):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              model:
                nested: oops
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")

    with pytest.raises(ProfileKeyError):
        apply_overlay(BASE, "legislation-agent")


def test_strict_off_downgrades_to_warning(tmp_path, monkeypatch, caplog):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
        components:
          legislation-agent:
            classifier:
              typo_key: 6
              model: "qwen3.6:27b"
        """,
    )
    monkeypatch.setenv("POLDER_PROFILE", "strix-halo-128gb")
    monkeypatch.setenv("POLDER_PROFILE_STRICT", "0")

    with caplog.at_level("WARNING"):
        merged = apply_overlay(BASE, "legislation-agent")

    assert merged["classifier"]["model"] == "qwen3.6:27b"
    assert "typo_key" not in merged["classifier"]
    assert any("typo_key" in record.getMessage() for record in caplog.records)


# ---------------------------------------------------------------------------
# Profile file validation
# ---------------------------------------------------------------------------


def test_missing_profile_lists_alternatives(tmp_path):
    _valid(tmp_path, "strix-halo-128gb")
    with pytest.raises(ProfileError) as exc:
        load_profile("apple-silicon-36gb")
    assert "strix-halo-128gb" in str(exc.value)


def test_id_must_match_filename(tmp_path):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: cpu-16gb
          role: serving
        components: {}
        """,
    )
    with pytest.raises(ProfileError) as exc:
        load_profile("strix-halo-128gb")
    assert "profile.id" in str(exc.value)


def test_role_is_required_and_constrained(tmp_path):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: trainer
        components: {}
        """,
    )
    with pytest.raises(ProfileError) as exc:
        load_profile("strix-halo-128gb")
    assert "role" in str(exc.value)


def test_runtime_blocks_are_lifted(tmp_path):
    _write(
        tmp_path,
        "strix-halo-128gb",
        """
        profile:
          id: strix-halo-128gb
          role: ingest
          llama:
            dir: "/opt/llama.cpp"
            build: b10375-vulkan
        components: {}
        """,
    )
    loaded = load_profile("strix-halo-128gb")
    assert loaded.runtime["llama"]["build"] == "b10375-vulkan"
    assert loaded.is_ingest
    assert not loaded.is_serving


def test_available_profiles_sorted(tmp_path):
    _valid(tmp_path, "strix-halo-128gb")
    _valid(tmp_path, "apple-silicon-36gb")
    assert available_profiles() == ["apple-silicon-36gb", "strix-halo-128gb"]


def test_invalid_yaml_reports_the_file(tmp_path):
    (tmp_path / "strix-halo-128gb.yaml").write_text("profile: [unclosed\n", encoding="utf-8")
    with pytest.raises(ProfileError) as exc:
        load_profile("strix-halo-128gb")
    assert "strix-halo-128gb.yaml" in str(exc.value)


# ---------------------------------------------------------------------------
# Fingerprint and operator banner
# ---------------------------------------------------------------------------


def test_platform_mismatch_is_reported_not_raised():
    other = "Linux" if profile_mod._platform_name() != "Linux" else "Darwin"
    prof = Profile(id="x", role="ingest", match={"platform": other})
    problems = profile_mod.fingerprint_problems(prof)
    assert problems
    assert other in problems[0]


def test_matching_platform_has_no_problems():
    prof = Profile(id="x", role="ingest", match={"platform": profile_mod._platform_name()})
    assert profile_mod.fingerprint_problems(prof) == []


def test_memory_expectation_reported_when_far_short():
    prof = Profile(id="x", role="ingest", expect={"unified_memory_gb_min": 100_000})
    problems = profile_mod.fingerprint_problems(prof)
    assert problems
    assert "memory" in problems[0]


def test_summary_lines_without_profile():
    assert "none" in summary_lines(None)[0]


def test_summary_lines_with_profile():
    prof = Profile(id="strix-halo-128gb", role="ingest", description="AMD unified-memory laptop")
    lines = summary_lines(prof)
    assert lines[0] == "profile: strix-halo-128gb (role=ingest)"
    assert "AMD unified-memory laptop" in lines[1]


def test_summary_lines_name_the_overridden_paths():
    prof = Profile(
        id="cpu-16gb",
        role="serving",
        components={
            "legislation-agent": {"classifier": {"model": "qwen3.5:4b", "think": "false"}},
            "jira-agent": {},
        },
    )

    lines = summary_lines(prof)

    assert "overrides legislation-agent: classifier.model, classifier.think" in lines
    assert not any("jira-agent" in line for line in lines)  # empty overlay: nothing to name


# ---------------------------------------------------------------------------
# The committed profiles must themselves be loadable
# ---------------------------------------------------------------------------


def test_committed_profiles_load(monkeypatch):
    """Guards against a typo in profiles/*.yaml reaching a machine."""
    monkeypatch.delenv("POLDER_PROFILES_DIR", raising=False)
    if not profile_mod.profiles_dir().is_dir():
        pytest.skip("no committed profiles yet")
    ids = available_profiles()
    assert ids, "profiles/ contains no profile at all"
    for profile_id in ids:
        loaded = load_profile(profile_id)
        assert loaded.role in ("serving", "ingest")
        for component, overlay in loaded.components.items():
            assert isinstance(overlay, dict), f"{profile_id}: {component}"


def test_committed_profiles_only_touch_existing_keys(monkeypatch):
    """Every overlay key must exist in the component's real config.yaml.

    This is the test that catches a renamed config key before an ingest run
    dies on it — it merges each committed profile against the actual
    config.yaml files in the repo.
    """
    monkeypatch.delenv("POLDER_PROFILES_DIR", raising=False)
    if not profile_mod.profiles_dir().is_dir():
        pytest.skip("no committed profiles yet")
    for profile_id in available_profiles():
        loaded = load_profile(profile_id)
        for component, _overlay in loaded.components.items():
            config_path = profile_mod.project_root() / component / "config.yaml"
            if not config_path.is_file():
                # Components move into agents/ and services/ in a later
                # migration step; until then a missing config is not an error.
                pytest.skip(f"{profile_id}: no committed config.yaml for '{component}' yet")
            raw = yaml.safe_load(config_path.read_text(encoding="utf-8"))
            apply_overlay(raw, component, profile=loaded)


def test_project_root_prefers_env(monkeypatch, tmp_path):
    monkeypatch.setenv("POLDER_ROOT", str(tmp_path))
    assert profile_mod.project_root() == tmp_path


def test_project_root_finds_nearest_profiles_dir(monkeypatch, tmp_path):
    monkeypatch.delenv("POLDER_ROOT", raising=False)
    (tmp_path / "profiles").mkdir()
    nested = tmp_path / "agents" / "files"
    nested.mkdir(parents=True)
    assert profile_mod.project_root(nested) == tmp_path.resolve()


def test_project_root_falls_back_to_start(monkeypatch, tmp_path):
    monkeypatch.delenv("POLDER_ROOT", raising=False)
    assert profile_mod.project_root(tmp_path) == tmp_path.resolve()


def test_profiles_dir_uses_project_root(monkeypatch, tmp_path):
    monkeypatch.delenv("POLDER_PROFILES_DIR", raising=False)
    monkeypatch.setenv("POLDER_ROOT", str(tmp_path))
    assert profile_mod.profiles_dir() == tmp_path / "profiles"


def test_project_root_finds_platform_config_marker(monkeypatch, tmp_path):
    monkeypatch.delenv("POLDER_ROOT", raising=False)
    (tmp_path / "polder.example.yaml").write_text("{}\n", encoding="utf-8")
    nested = tmp_path / "apps" / "api"
    nested.mkdir(parents=True)
    assert profile_mod.project_root(nested) == tmp_path.resolve()
