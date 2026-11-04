"""Data models for the Jira agent storage layer."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Project:
    """Represents a Jira project stored in SQLite."""

    project_key: str
    name: str = ""
    lead: str | None = None
    last_synced_at: str | None = None
    source: str = "zip"  # "zip" | "api"


@dataclass
class Issue:
    """Represents a Jira issue stored in SQLite.

    `full_text` is the composed document used for embedding (summary +
    description + comments + attachments + links + transitions).
    """

    project_key: str
    issue_key: str  # e.g. "PROJ-123"
    issue_type: str | None = None
    status: str | None = None
    priority: str | None = None
    summary: str | None = None
    description: str | None = None  # raw description text
    full_text: str | None = None  # composed document for RAG
    reporter: str | None = None
    assignee: str | None = None
    resolution: str | None = None
    created: str | None = None
    updated: str | None = None
    extraction_version: int | None = None
    embedded_text_hash: str | None = None
    embedding_version: int | None = None
    source: str = "zip"
    ingested_at: str | None = None
    db_id: int | None = None


@dataclass
class Comment:
    """Represents a comment on a Jira issue."""

    issue_key: str
    comment_id: str
    author: str | None = None
    created: str | None = None
    body: str | None = None


@dataclass
class JiraAttachment:
    """Represents an attachment on a Jira issue."""

    issue_key: str
    attachment_id: str
    file_name: str | None = None
    mime: str | None = None
    extracted_text: str | None = None
    db_id: int | None = None


@dataclass
class IssueLink:
    """Represents a link between two Jira issues."""

    from_issue: str
    to_issue: str
    link_type: str  # blocks, relates, duplicates, ...


@dataclass
class Transition:
    """Represents a status transition from the Jira changelog."""

    issue_key: str
    from_status: str | None
    to_status: str | None
    at: str | None
    by: str | None


@dataclass
class PipelineRunResult:
    """Result summary of a pipeline ingestion run."""

    source: str  # project key or "all"
    issues_ingested: int = 0
    issues_skipped: int = 0
    issues_updated: int = 0
    error_message: str | None = None
    started_at: str | None = None
    finished_at: str | None = None
    status: str = "done"  # "running" | "done" | "failed"
