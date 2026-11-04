"""Config loading tests, focused on the domains.known_file external-taxonomy path."""

import pytest

from polder_agent_filesystem.config import Settings, load_config

MINIMAL_CONFIG = """
domains:
  fallback_domain: "GENERAL"
  known_file: "{known_file}"
"""

INLINE_CONFIG = """
domains:
  fallback_domain: "GENERAL"
  known:
    - key: "FINANCE"
      name: "Finance"
      keywords: ["invoice"]
      path_hints: ["finance"]
"""

VALID_DOMAINS_YAML = """
known:
  - key: "FINANCE"
    name: "Finance"
    keywords: ["invoice"]
    path_hints: ["finance"]
  - key: "GENERAL"
    name: "General"
    keywords: []
    path_hints: []
"""


def test_known_file_loads_relative_to_config_dir(tmp_path):
    (tmp_path / "domains.yaml").write_text(VALID_DOMAINS_YAML, encoding="utf-8")
    config_path = tmp_path / "config.yaml"
    config_path.write_text(MINIMAL_CONFIG.format(known_file="domains.yaml"), encoding="utf-8")

    settings = load_config(config_path)

    assert settings.domains.known_file == "domains.yaml"
    assert settings.domains.fallback_domain == "GENERAL"
    assert [d.key for d in settings.domains.known] == ["FINANCE", "GENERAL"]


def test_known_file_missing_raises(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text(
        MINIMAL_CONFIG.format(known_file="does-not-exist.yaml"), encoding="utf-8"
    )

    with pytest.raises(FileNotFoundError):
        load_config(config_path)


def test_known_file_empty_known_list_raises(tmp_path):
    (tmp_path / "domains.yaml").write_text("known: []\n", encoding="utf-8")
    config_path = tmp_path / "config.yaml"
    config_path.write_text(MINIMAL_CONFIG.format(known_file="domains.yaml"), encoding="utf-8")

    with pytest.raises(ValueError, match="known"):
        load_config(config_path)


def test_known_file_malformed_missing_known_key_raises(tmp_path):
    # Misspelled top-level key ("knwon" instead of "known") -> .get("known", []) is empty.
    (tmp_path / "domains.yaml").write_text("knwon:\n  - key: FINANCE\n", encoding="utf-8")
    config_path = tmp_path / "config.yaml"
    config_path.write_text(MINIMAL_CONFIG.format(known_file="domains.yaml"), encoding="utf-8")

    with pytest.raises(ValueError, match="known"):
        load_config(config_path)


def test_without_known_file_uses_inline_known_list(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text(INLINE_CONFIG, encoding="utf-8")

    settings = load_config(config_path)

    assert settings.domains.known_file == ""
    assert [d.key for d in settings.domains.known] == ["FINANCE"]


def test_language_defaults_to_english(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text(INLINE_CONFIG, encoding="utf-8")

    assert load_config(config_path).language == "en"
    assert Settings().language == "en"


def test_language_is_read_and_normalized(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text('language: " NL "\n' + INLINE_CONFIG, encoding="utf-8")

    assert load_config(config_path).language == "nl"


def test_a_language_without_a_catalog_stops_the_process(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text("language: xx\n" + INLINE_CONFIG, encoding="utf-8")

    with pytest.raises(ValueError, match="no message catalog"):
        load_config(config_path)


def test_a_non_mapping_config_is_rejected(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text("- just\n- a list\n", encoding="utf-8")

    with pytest.raises(ValueError, match="mapping"):
        load_config(config_path)
