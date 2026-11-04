"""Tests for polder_sdk.locale."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from polder_sdk.locale import CatalogError, flatten, load_catalog, parse_catalog


def test_flatten_nested_keys() -> None:
    assert flatten({"a": {"b": "x", "c": {"d": "y"}}, "e": "z"}) == {
        "a.b": "x",
        "a.c.d": "y",
        "e": "z",
    }


def test_flatten_rejects_non_string_leaves() -> None:
    with pytest.raises(ValueError, match=r"a\.b"):
        flatten({"a": {"b": 3}})


def test_get_formats_parameters() -> None:
    catalog = parse_catalog("greet: 'Hello {name}'", "en")
    assert catalog.get("greet", name="Ada") == "Hello Ada"


def test_template_without_params_is_returned_verbatim() -> None:
    catalog = parse_catalog("literal: 'Use {braces} as-is'", "en")
    assert catalog.get("literal") == "Use {braces} as-is"


def test_missing_key_falls_back_then_fails() -> None:
    english = parse_catalog("a: A\nb: B", "en")
    dutch = parse_catalog("a: Aa", "nl", fallback=english)

    assert dutch.get("a") == "Aa"
    assert dutch.get("b") == "B"
    assert "b" in dutch
    with pytest.raises(CatalogError, match="nope"):
        dutch.get("nope")


@pytest.fixture
def package(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    root = tmp_path / "demo_pkg"
    (root / "locales").mkdir(parents=True)
    (root / "__init__.py").write_text("", encoding="utf-8")
    (root / "locales" / "en.yaml").write_text(
        "ui:\n  title: Search\n  empty: 'Nothing for {q}'\n", encoding="utf-8"
    )
    (root / "locales" / "nl.yaml").write_text("ui:\n  title: Zoeken\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delitem(sys.modules, "demo_pkg", raising=False)
    return "demo_pkg"


def test_load_catalog_from_package(package: str) -> None:
    english = load_catalog(package)
    dutch = load_catalog(package, "nl")

    assert english.get("ui.title") == "Search"
    assert dutch.get("ui.title") == "Zoeken"
    assert dutch.get("ui.empty", q="x") == "Nothing for x"


def test_load_catalog_unknown_language(package: str) -> None:
    with pytest.raises(FileNotFoundError, match="'fr'"):
        load_catalog(package, "fr")


def test_language_directory_is_merged(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = tmp_path / "split_pkg"
    (root / "locales" / "en").mkdir(parents=True)
    (root / "__init__.py").write_text("", encoding="utf-8")
    (root / "locales" / "en" / "server.yaml").write_text("server:\n  title: Hi\n", encoding="utf-8")
    (root / "locales" / "en" / "rag.yaml").write_text("rag:\n  empty: None\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delitem(sys.modules, "split_pkg", raising=False)

    catalog = load_catalog("split_pkg")
    assert catalog.get("server.title") == "Hi"
    assert catalog.get("rag.empty") == "None"


def test_duplicate_keys_across_files_fail(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = tmp_path / "dup_pkg"
    (root / "locales" / "en").mkdir(parents=True)
    (root / "__init__.py").write_text("", encoding="utf-8")
    for name in ("a.yaml", "b.yaml"):
        (root / "locales" / "en" / name).write_text("same:\n  key: x\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delitem(sys.modules, "dup_pkg", raising=False)

    with pytest.raises(ValueError, match=r"same\.key"):
        load_catalog("dup_pkg")
