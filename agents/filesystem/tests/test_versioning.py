"""Version predicate tests (None/lower/equal/higher semantics)."""

from polder_agent_filesystem.pipeline.versioning import (
    CLASSIFICATION_VERSION,
    CLASSIFICATION_VERSION_HISTORY,
    PARSER_VERSION_HISTORY,
    PARSER_VERSIONS,
    is_from_newer_version,
    needs_reclassify,
    needs_reparse,
    parser_version_for,
)
from polder_agent_filesystem.rag.versioning import (
    EMBEDDING_VERSION,
    EMBEDDING_VERSION_HISTORY,
    needs_re_embedding,
)


def test_history_contains_current_versions():
    assert CLASSIFICATION_VERSION in CLASSIFICATION_VERSION_HISTORY
    assert EMBEDDING_VERSION in EMBEDDING_VERSION_HISTORY
    for ext, version in PARSER_VERSIONS.items():
        assert version in PARSER_VERSION_HISTORY[ext], f"missing history for {ext}"


def test_parser_version_for_unknown_extension():
    assert parser_version_for("exe") == 0
    assert parser_version_for(".PDF") == PARSER_VERSIONS["pdf"]


def test_needs_reparse_semantics():
    current = PARSER_VERSIONS["pdf"]
    assert needs_reparse(None, "pdf") is True
    assert needs_reparse(current - 1, "pdf") is True
    assert needs_reparse(current, "pdf") is False


def test_needs_reclassify_semantics():
    assert needs_reclassify(None) is True
    assert needs_reclassify(CLASSIFICATION_VERSION - 1) is True
    assert needs_reclassify(CLASSIFICATION_VERSION) is False


def test_needs_re_embedding_semantics():
    assert needs_re_embedding(None) is True
    assert needs_re_embedding(EMBEDDING_VERSION - 1) is True
    assert needs_re_embedding(EMBEDDING_VERSION) is False


def test_downgrade_detection():
    assert is_from_newer_version(PARSER_VERSIONS["pdf"] + 1, "pdf", None) is True
    assert is_from_newer_version(None, "pdf", CLASSIFICATION_VERSION + 1) is True
    assert is_from_newer_version(PARSER_VERSIONS["pdf"], "pdf", CLASSIFICATION_VERSION) is False
