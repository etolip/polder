"""Data models for the Confluence agent storage layer."""

from dataclasses import dataclass


@dataclass
class Page:
    """Represents a Confluence page stored in SQLite."""

    space_key: str
    page_id: str
    title: str
    url: str | None = None
    last_modified: str | None = None
    full_text: str | None = None
    extraction_version: int | None = None
    embedded_text_hash: str | None = None
    embedding_version: int | None = None
    source: str = "zip"  # "zip" | "api"
    ingested_at: str | None = None
    db_id: int | None = None  # SQLite row id after insert


@dataclass
class Attachment:
    """Represents a Confluence attachment stored in SQLite."""

    space_key: str
    attachment_id: str
    file_name: str | None = None
    content_type: str | None = None
    full_text: str | None = None
    extraction_version: int | None = None
    embedded_text_hash: str | None = None
    embedding_version: int | None = None
    page_id_fk: int | None = None  # FK to pages.id
    ingested_at: str | None = None
    db_id: int | None = None


@dataclass
class PipelineRunResult:
    """Result summary of a pipeline ingestion run."""

    source: str  # space key or "all"
    pages_ingested: int = 0
    pages_skipped: int = 0
    pages_updated: int = 0
    error_message: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    status: str = "done"  # "running" | "done" | "failed"
