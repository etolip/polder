"""Tool registry of the document-tools service.

Tools register themselves at import time with :func:`register`. ``GET /tools`` serves the
registry and ``POST /extract`` dispatches to it by id.

Tools that import torch, transformers, sentence-transformers, or faiss must set the macOS
fork-safety environment variables (``OBJC_DISABLE_INITIALIZE_FORK_SAFETY=YES``, single-threaded
OpenMP and MKL) *before* the heavy import, ideally inside the function that needs them. The
bundled tools are deterministic and import no ML libraries.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Protocol

from polder_document_tools.schema import DocumentTool, DocumentToolSpec
from polder_sdk.locale import Catalog


class Tool(Protocol):
    """A registered document tool.

    ``run`` is called in a worker thread. It returns a dict with the keys ``payload`` (a
    JSON-serializable object owned by the tool), ``best_confidence``, ``evidence`` (rows with
    ``page``, ``confidence``, ``snippet``), and ``extraction_version``.
    """

    metadata: DocumentToolSpec

    def run(self, path: Path, options: dict[str, Any] | None) -> dict[str, Any]: ...


REGISTRY: dict[str, Tool] = {}


def register(tool: Tool) -> Tool:
    """Add a tool to the registry and return it."""
    REGISTRY[tool.metadata.id] = tool
    return tool


def get_tool(tool_id: str) -> Tool | None:
    """Return the tool registered under ``tool_id``, or None."""
    return REGISTRY.get(tool_id)


def list_tools(catalog: Catalog) -> list[DocumentTool]:
    """Public metadata of every registered tool, with texts from ``catalog``.

    Raises:
        polder_sdk.locale.CatalogError: if a tool has no label or description in the catalog.
    """
    return [
        DocumentTool(
            id=spec.id,
            label=catalog.get(spec.label_key),
            description=catalog.get(spec.description_key),
            supported_mime=list(spec.supported_mime),
            kind=spec.kind,
            estimated_seconds=spec.estimated_seconds,
            extraction_version=spec.extraction_version,
        )
        for spec in (tool.metadata for tool in REGISTRY.values())
    ]


# Import the bundled tools so the registry is populated when this package is imported.
# Add new tools here.
from polder_document_tools.tools import origin as _origin  # noqa: E402, F401
