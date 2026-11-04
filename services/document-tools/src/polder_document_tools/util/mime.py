"""MIME magic-byte sniffer.

The file extension and the declared Content-Type are both client-controlled. The leading bytes of
every upload are checked here as well; if they do not match the declared MIME type, the request
is rejected with HTTP 415.
"""

from __future__ import annotations

# Declared MIME type -> accepted leading bytes. Only formats the service accepts are listed;
# extend it together with new tools instead of turning this into a generic sniffer.
_MAGIC: dict[str, tuple[bytes, ...]] = {
    "application/pdf": (b"%PDF-",),
}


def magic_bytes_check(head: bytes, declared_mime: str) -> bool:
    """Return True if ``head`` starts with a magic prefix of ``declared_mime``.

    Unknown MIME types return False; the caller allows MIME types through the
    ``allowedMimeTypes`` setting.
    """
    if declared_mime not in _MAGIC:
        return False
    return any(head.startswith(prefix) for prefix in _MAGIC[declared_mime])


def magic_head_size() -> int:
    """Number of leading bytes the caller must peek at for the sniffer."""
    return max(len(prefix) for prefixes in _MAGIC.values() for prefix in prefixes)
