"""Polder rerank service: a cross-encoder reranker for hits from different agents."""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("polder-rerank")
except PackageNotFoundError:  # pragma: no cover - running from a source tree without metadata
    __version__ = "0.0.0"

__all__ = ["__version__"]
