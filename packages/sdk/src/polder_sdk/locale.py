"""Message catalogs for user-facing text: prompts, UI strings, and fallback answers.

Each component ships one YAML file per language inside its package, for example
``polder_agent_filesystem/locales/en.yaml`` and ``.../nl.yaml``. Keys are dotted paths and
values are ``str.format`` templates::

    synthesize:
      system_prompt: |
        You answer questions using only the sources below.
      no_results: "No relevant documents found for: {query}"

English is the reference language. A key that is missing in the selected language falls back to
English, and a key that is missing in English too is a hard error, so a typo can never ship an
empty prompt.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from importlib import resources
from importlib.resources.abc import Traversable
from typing import Any

import yaml

logger = logging.getLogger(__name__)

DEFAULT_LANGUAGE = "en"


class CatalogError(KeyError):
    """A message key does not exist in the selected language or in the fallback."""


@dataclass(frozen=True)
class Catalog:
    """Messages for one language, with a fallback catalog for missing keys."""

    language: str
    messages: dict[str, str]
    fallback: Catalog | None = field(default=None, repr=False)

    def get(self, key: str, /, **params: Any) -> str:
        """Return the message for ``key``, formatted with ``params``."""
        template = self.messages.get(key)
        if template is None and self.fallback is not None:
            template = self.fallback.messages.get(key)
            if template is not None:
                logger.debug(
                    "message %r missing in %r, using %r", key, self.language, self.fallback.language
                )
        if template is None:
            raise CatalogError(f"unknown message key {key!r} (language {self.language!r})")
        return template.format(**params) if params else template

    def __contains__(self, key: object) -> bool:
        return key in self.messages or (self.fallback is not None and key in self.fallback)


def flatten(tree: dict[str, Any], prefix: str = "") -> dict[str, str]:
    """Flatten nested mappings into dotted keys. Leaves must be strings."""
    flat: dict[str, str] = {}
    for key, value in tree.items():
        dotted = f"{prefix}.{key}" if prefix else str(key)
        if isinstance(value, dict):
            flat.update(flatten(value, dotted))
        elif isinstance(value, str):
            flat[dotted] = value
        else:
            raise ValueError(f"message {dotted!r} must be a string, got {type(value).__name__}")
    return flat


def parse_catalog(text: str, language: str, fallback: Catalog | None = None) -> Catalog:
    """Build a catalog from YAML text."""
    tree = yaml.safe_load(text) or {}
    if not isinstance(tree, dict):
        raise ValueError(f"catalog for {language!r} must be a mapping")
    return Catalog(language=language, messages=flatten(tree), fallback=fallback)


def _read_language(base: Traversable, package: str, language: str) -> dict[str, str]:
    """Messages of one language: ``<lang>.yaml``, or every ``*.yaml`` in ``<lang>/`` merged."""
    single = base.joinpath(f"{language}.yaml")
    if single.is_file():
        return parse_catalog(single.read_text(encoding="utf-8"), language).messages
    directory = base.joinpath(language)
    if not directory.is_dir():
        raise FileNotFoundError(f"{package} has no catalog for language {language!r}")
    merged: dict[str, str] = {}
    for part in sorted(directory.iterdir(), key=lambda p: p.name):
        if not part.name.endswith(".yaml"):
            continue
        messages = parse_catalog(part.read_text(encoding="utf-8"), language).messages
        duplicates = merged.keys() & messages.keys()
        if duplicates:
            raise ValueError(
                f"duplicate message keys in {language}/{part.name}: {sorted(duplicates)}"
            )
        merged.update(messages)
    return merged


def load_catalog(package: str, language: str = DEFAULT_LANGUAGE) -> Catalog:
    """Load the ``language`` catalog of ``package``, falling back to English per key.

    A package ships either ``locales/<lang>.yaml`` or a ``locales/<lang>/`` directory whose
    ``*.yaml`` files are merged (useful when separate modules own separate message groups).

    Raises:
        FileNotFoundError: if the package ships no English catalog, or no catalog for an
            explicitly requested language.
        ValueError: if two files of one language define the same key.
    """
    base = resources.files(package).joinpath("locales")
    english = Catalog(DEFAULT_LANGUAGE, _read_language(base, package, DEFAULT_LANGUAGE))
    if language == DEFAULT_LANGUAGE:
        return english
    return Catalog(language, _read_language(base, package, language), fallback=english)
