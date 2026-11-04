"""Text chunker for Confluence page content.

Splits text on paragraph boundaries (\\n\\n); each paragraph becomes one chunk, truncated to
``max_chars``, with the page title as a prefix.

The index manager does not use this helper: it chunks through ``polder_sdk.chunking``, which
splits long paragraphs instead of truncating them. This module keeps the earlier truncating
behavior and is not part of the pipeline. A change to the chunking logic or to chunk_max_chars
requires an EMBEDDING_VERSION bump in storage/versioning.py.
"""

import logging

logger = logging.getLogger("confluence.processor.chunker")


def chunk_text(
    title: str,
    text: str,
    max_chars: int,
    overlap_chars: int = 0,
) -> list[str]:
    """Split text into chunks with a title prefix.

    Args:
        title:        Page title; added as a prefix to every chunk.
        text:         The full text of the page.
        max_chars:    Maximum characters per chunk (excluding the prefix).
        overlap_chars: Not used in the current implementation (reserved for a future
                       sliding-window approach). May be 0.

    Returns:
        List of chunk strings. Each chunk starts with "### {title}\\n\\n".
        Empty text yields an empty list.
    """
    if not text or not text.strip():
        return []

    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    if not paragraphs:
        return []

    chunks: list[str] = []
    for para in paragraphs:
        truncated = para[:max_chars]
        chunk = f"### {title}\n\n{truncated}"
        chunks.append(chunk)

    return chunks
