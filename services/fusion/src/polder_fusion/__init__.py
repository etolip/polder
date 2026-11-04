"""Polder fusion service: one grounded, cited answer from the top hits of every agent."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("polder-fusion")
except PackageNotFoundError:  # pragma: no cover - running from a source tree without metadata
    __version__ = "0.0.0"

__all__ = ["__version__"]
