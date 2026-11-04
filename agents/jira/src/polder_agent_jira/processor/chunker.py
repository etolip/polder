"""Text chunker for Jira issue documents.

Splits the composed issue text on paragraph boundaries (\\n\\n). Each
chunk is prefixed with `### [ISSUE-KEY] summary` so the embedding model
gets locality context, the same pattern as the Confluence agent.

A change in chunking logic or chunk_max_chars requires an
EMBEDDING_VERSION bump in storage/versioning.py.

Known limitation, kept on purpose: a paragraph longer than ``max_chars`` is
cut at ``max_chars`` and the rest of that paragraph is not embedded. Fixing it
changes the chunk set, so it waits for the next EMBEDDING_VERSION.
"""

import logging

logger = logging.getLogger("jira.processor.chunker")


def chunk_text(
    issue_key: str,
    summary: str,
    text: str,
    max_chars: int,
    overlap_chars: int = 0,
) -> list[str]:
    """Split issue text into chunks with an issue-key prefix.

    Args:
        issue_key:    e.g. "PROJ-123" — used as visible prefix.
        summary:      The issue summary, joined with the key in the prefix.
        text:         Composed issue document.
        max_chars:    Max chars per chunk body (excl. prefix).
        overlap_chars: Reserved for future sliding-window mode. Currently 0.

    Returns:
        List of chunk strings. Each chunk starts with the prefix line.
        Empty text → empty list.
    """
    if not text or not text.strip():
        return []

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    if not paragraphs:
        return []

    prefix = f"### [{issue_key}] {summary}".strip()
    chunks: list[str] = []
    for para in paragraphs:
        truncated = para[:max_chars]
        chunks.append(f"{prefix}\n\n{truncated}")

    return chunks
