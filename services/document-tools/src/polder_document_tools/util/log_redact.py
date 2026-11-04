"""Filename redaction helpers.

Raw filenames may carry personal data (customer names, project codes, SKUs). The service never
logs raw filenames: every log line that refers to an upload uses :func:`safe_log_filename`, which
emits a short SHA-256 fingerprint plus the byte length only.
"""

from __future__ import annotations

import hashlib


def hash_filename(name: str) -> str:
    """Return the first 8 hex characters of SHA-256(name).

    Enough for log correlation without leaking the raw name.
    """
    digest = hashlib.sha256((name or "").encode("utf-8", errors="replace")).hexdigest()
    return digest[:8]


def safe_log_filename(name: str) -> str:
    """Return ``"<sha256:abcd1234>:N-bytes"``, the canonical log-safe form of a filename.

    The byte count helps operators tell upload truncation apart from extractor bugs without
    revealing the original filename.
    """
    short = hash_filename(name)
    n = len((name or "").encode("utf-8", errors="replace"))
    return f"<sha256:{short}>:{n}-bytes"


def sha256_hex(data: bytes) -> str:
    """Full SHA-256 hex digest of the uploaded bytes (``fileSha256`` in the job status)."""
    return hashlib.sha256(data).hexdigest()
