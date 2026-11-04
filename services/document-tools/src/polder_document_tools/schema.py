"""Pydantic models of the document-tools wire contract.

Response models alias to camelCase so the JSON wire matches the TypeScript contracts of the API
gateway; the Python attribute names stay snake_case inside the service.

Display texts (a tool's label and description) are not part of a tool's registration. They live in
the message catalog (``locales/<language>/tools.yaml``) and are resolved per configured language.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    """Base for all wire models: emit and accept camelCase keys."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# ---------------------------------------------------------------------------
# Tool registry
# ---------------------------------------------------------------------------

DocumentToolKind = Literal["deterministic", "llm"]


@dataclass(frozen=True)
class DocumentToolSpec:
    """Language-neutral registration of one tool.

    The label and description are looked up in the message catalog under
    ``tools.<id>.label`` and ``tools.<id>.description``.
    """

    id: str
    supported_mime: tuple[str, ...]
    kind: DocumentToolKind
    estimated_seconds: int
    extraction_version: int

    @property
    def label_key(self) -> str:
        return f"tools.{self.id}.label"

    @property
    def description_key(self) -> str:
        return f"tools.{self.id}.description"


class DocumentTool(CamelModel):
    """One registry entry as served by ``GET /tools``; texts are in the configured language."""

    id: str
    label: str
    description: str
    supported_mime: list[str]
    kind: DocumentToolKind
    estimated_seconds: int
    extraction_version: int


class DocumentToolsRegistryResponse(CamelModel):
    tools: list[DocumentTool]


# ---------------------------------------------------------------------------
# Job lifecycle
# ---------------------------------------------------------------------------

DocumentJobStatusKind = Literal["queued", "running", "done", "error"]


class DocumentExtractResponse(CamelModel):
    job_id: str
    tool_id: str
    status: DocumentJobStatusKind
    position: int
    queue_size: int
    message: str


# ---------------------------------------------------------------------------
# Tool results
# ---------------------------------------------------------------------------


class DocumentEvidence(CamelModel):
    page: int
    confidence: float
    snippet: str


class DocumentToolResult(CamelModel):
    """Result of any tool: common fields plus a tool-specific ``payload`` object.

    The shape of ``payload`` is owned by the tool (``pdf-origin`` documents its own).
    """

    tool_id: str
    best_confidence: float
    evidence: list[DocumentEvidence]
    extraction_version: int
    payload: dict[str, Any]


class DocumentJobStatus(CamelModel):
    job_id: str
    tool_id: str
    status: DocumentJobStatusKind
    file_sha256: str
    file_size_bytes: int
    created_at: int
    started_at: int | None
    finished_at: int | None
    queue_seconds: float | None
    run_seconds: float | None
    total_seconds: float
    position: int
    queue_size: int
    is_busy: bool
    result: DocumentToolResult | None
    error: str | None


class HealthResponse(BaseModel):
    """Health-check payload."""

    status: str
    service: str
    version: str
