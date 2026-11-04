"""Polder document-tools service: deterministic document analyzers behind a tool registry.

A loopback FastAPI service. Tools register themselves in :mod:`polder_document_tools.tools`;
the bundled example is ``pdf-origin``, which finds the countries of origin and dispatch in a PDF.
"""

from importlib.metadata import PackageNotFoundError, version

try:
    __version__ = version("polder-document-tools")
except PackageNotFoundError:  # pragma: no cover - running from a source tree without metadata
    __version__ = "0.0.0"

__all__ = ["__version__"]
