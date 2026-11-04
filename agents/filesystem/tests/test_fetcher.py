"""Scanner tests using tmp_path trees."""

from pathlib import Path

import pytest

from polder_agent_filesystem.config import SourceRootConfig, SourcesConfig
from polder_agent_filesystem.fetcher.filesystem_fetcher import (
    RootUnavailableError,
    scan_all_roots,
    scan_root,
)


@pytest.fixture
def tree(tmp_path):
    (tmp_path / "sub" / "deep").mkdir(parents=True)
    (tmp_path / "doc1.docx").write_bytes(b"x" * 200)
    (tmp_path / "sub" / "doc2.pdf").write_bytes(b"y" * 300)
    (tmp_path / "sub" / "deep" / "sheet.xlsx").write_bytes(b"z" * 400)
    (tmp_path / "ignore.txt").write_bytes(b"t" * 200)  # extension filter
    (tmp_path / "~$temp.docx").write_bytes(b"l" * 200)  # exclude pattern
    (tmp_path / "tiny.docx").write_bytes(b"s" * 10)  # below min size
    (tmp_path / "huge.pdf").write_bytes(b"h" * (2 * 1024 * 1024))  # above max
    return tmp_path


def _sources(root: Path) -> SourcesConfig:
    return SourcesConfig(
        roots=[SourceRootConfig(key="test", path=str(root), enabled=True)],
        exclude_patterns=["~$*", "*.tmp"],
        follow_symlinks=False,
        max_file_size_mb=1,
    )


def _parsable(files) -> list[str]:
    """Names of files the scanner expects to be parsed (skip_reason unset)."""
    return sorted(f.relpath.replace("\\", "/") for f in files if not f.skip_reason)


def test_scan_finds_allowed_extensions_recursively(tree):
    sources = _sources(tree)
    files = scan_root(sources.roots[0], sources, {"pdf", "docx", "xlsx"}, min_file_size_bytes=100)
    assert _parsable(files) == ["doc1.docx", "sub/deep/sheet.xlsx", "sub/doc2.pdf"]
    by_name = {f.relpath.replace("\\", "/"): f for f in files}
    assert by_name["doc1.docx"].extension == "docx"
    assert by_name["doc1.docx"].size_bytes == 200
    assert by_name["doc1.docx"].root_key == "test"


def test_oversized_file_is_returned_flagged_not_dropped(tree):
    """It must stay visible: dropping it here would make it indistinguishable
    from a deleted file and it would silently go 'missing'."""
    sources = _sources(tree)
    files = scan_root(sources.roots[0], sources, {"pdf", "docx", "xlsx"}, min_file_size_bytes=100)
    by_name = {f.relpath.replace("\\", "/"): f for f in files}
    assert "huge.pdf" in by_name, "oversized file was dropped from the scan"
    huge = by_name["huge.pdf"]
    assert huge.skip_reason is not None
    assert "oversized" in huge.skip_reason
    assert "max_file_size_mb=1" in huge.skip_reason
    assert huge.size_bytes == 2 * 1024 * 1024
    # Everything else stays unflagged.
    assert all(f.skip_reason is None for n, f in by_name.items() if n != "huge.pdf")


def test_root_exclude_prunes_subtree(tree):
    sources = _sources(tree)
    sources.roots[0].exclude = ["sub"]
    files = scan_root(sources.roots[0], sources, {"pdf", "docx", "xlsx"}, min_file_size_bytes=100)
    assert _parsable(files) == ["doc1.docx"]


def test_root_exclude_matches_relative_path(tree):
    sources = _sources(tree)
    # "/" also matches on Windows: fnmatch normcases both sides to "\".
    sources.roots[0].exclude = ["sub/deep"]
    files = scan_root(sources.roots[0], sources, {"pdf", "docx", "xlsx"}, min_file_size_bytes=100)
    assert _parsable(files) == ["doc1.docx", "sub/doc2.pdf"]


def test_unreachable_root_raises(tmp_path):
    sources = SourcesConfig(
        roots=[SourceRootConfig(key="gone", path=str(tmp_path / "nope"), enabled=True)],
    )
    with pytest.raises(RootUnavailableError):
        scan_root(sources.roots[0], sources, {"pdf"})


def test_disabled_root_skipped(tree):
    sources = _sources(tree)
    sources.roots[0].enabled = False
    assert scan_all_roots(sources, {"pdf"}) == {}
