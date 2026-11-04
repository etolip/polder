"""Resolve ``${NAME}`` environment references in loaded configuration.

Configuration files keep secrets and host-specific values out of the file by referencing
environment variables. This module resolves those references recursively and fails loudly
when a variable is missing, so an unset secret never reaches runtime as a literal placeholder.

Supported syntax inside any string value:

- ``${NAME}``: required; missing raises :class:`UnresolvedEnvVarError`
- ``${NAME:-default}``: falls back to ``default`` when ``NAME`` is unset or empty
- ``$${``: escape that produces a literal ``${``
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

_REF = re.compile(r"\$\$\{|\$\{(?P<name>[A-Za-z_][A-Za-z0-9_]*)(?::-(?P<default>[^}]*))?\}")


@dataclass(frozen=True)
class MissingEnvVar:
    """A reference that could not be resolved, with its location in the config tree."""

    name: str
    path: str


class UnresolvedEnvVarError(ValueError):
    """Raised when one or more required environment references are not set."""

    def __init__(self, missing: list[MissingEnvVar]) -> None:
        self.missing = missing
        details = ", ".join(f"{m.name} (at {m.path or '<root>'})" for m in missing)
        super().__init__(f"Unset environment variable(s): {details}")


def resolve_env_refs(value: Any, env: Mapping[str, str] | None = None) -> Any:
    """Return a copy of ``value`` with every ``${NAME}`` reference resolved.

    Dicts, lists, and tuples are traversed recursively; non-string leaves are returned
    unchanged. All missing variables are collected and reported together.

    Args:
        value: A parsed configuration tree (for example, the result of ``yaml.safe_load``).
        env: Environment to resolve against. Defaults to ``os.environ``.

    Raises:
        UnresolvedEnvVarError: If a required reference has no value and no default.
    """
    environ = os.environ if env is None else env
    missing: list[MissingEnvVar] = []
    resolved = _resolve(value, environ, "", missing)
    if missing:
        raise UnresolvedEnvVarError(missing)
    return resolved


def _resolve(value: Any, env: Mapping[str, str], path: str, missing: list[MissingEnvVar]) -> Any:
    if isinstance(value, str):
        return _resolve_str(value, env, path, missing)
    if isinstance(value, dict):
        return {k: _resolve(v, env, _join(path, str(k)), missing) for k, v in value.items()}
    if isinstance(value, list | tuple):
        items = [_resolve(v, env, f"{path}[{i}]", missing) for i, v in enumerate(value)]
        return type(value)(items)
    return value


def _resolve_str(text: str, env: Mapping[str, str], path: str, missing: list[MissingEnvVar]) -> str:
    def substitute(match: re.Match[str]) -> str:
        name = match.group("name")
        if name is None:  # the $${ escape
            return "${"
        current = env.get(name)
        if current:
            return current
        default = match.group("default")
        if default is not None:
            return default
        missing.append(MissingEnvVar(name=name, path=path))
        return match.group(0)

    return _REF.sub(substitute, text)


def _join(path: str, key: str) -> str:
    return f"{path}.{key}" if path else key
