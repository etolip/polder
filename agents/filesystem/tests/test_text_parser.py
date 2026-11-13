"""Plain-text and Markdown parsing (.txt, .md).

Both go through one reader: the text as written, line endings normalized, the same encoding
fallbacks as the other text-like parsers, and a file that is not text reported as a parse error.
"""

from __future__ import annotations

import pytest

from polder_agent_filesystem.config import ParserExtensionConfig, ParsersConfig
from polder_agent_filesystem.pipeline.versioning import PARSER_VERSIONS
from polder_agent_filesystem.processor.parser_registry import (
    EmptyContentError,
    ParseError,
    extract_text,
)


@pytest.fixture
def parsers() -> ParsersConfig:
    return ParsersConfig(
        extensions={
            "txt": ParserExtensionConfig(enabled=True, max_bytes_mb=1),
            "md": ParserExtensionConfig(enabled=True, max_bytes_mb=1),
        }
    )


def test_markdown_keeps_headings_and_is_not_rendered(tmp_path, parsers):
    f = tmp_path / "guide.md"
    f.write_text("# Guide\n\n## Day one\n\n- Arrive at **09:30**.\n", encoding="utf-8")
    text = extract_text(str(f), "md", parsers)
    assert text == "# Guide\n\n## Day one\n\n- Arrive at **09:30**."


def test_plain_text_is_read_as_written(tmp_path, parsers):
    f = tmp_path / "faq.txt"
    f.write_text("Q: Trial?\nA: 21 days.\n", encoding="utf-8")
    assert extract_text(str(f), "txt", parsers) == "Q: Trial?\nA: 21 days."


def test_the_extension_is_case_insensitive(tmp_path, parsers):
    f = tmp_path / "NOTES.TXT"
    f.write_text("hello world", encoding="utf-8")
    assert extract_text(str(f), "TXT", parsers) == "hello world"


def test_windows_and_old_mac_line_endings_are_normalized(tmp_path, parsers):
    f = tmp_path / "crlf.txt"
    f.write_bytes(b"one\r\ntwo\rthree\n")
    assert extract_text(str(f), "txt", parsers) == "one\ntwo\nthree"


def test_utf8_bom_is_dropped(tmp_path, parsers):
    f = tmp_path / "bom.txt"
    f.write_bytes(b"\xef\xbb\xbfCaf\xc3\xa9 open")  # BOM, then "Café open" in UTF-8
    assert extract_text(str(f), "txt", parsers) == "Café open"


def test_cp1252_without_bom_decodes(tmp_path, parsers):
    f = tmp_path / "legacy.txt"
    f.write_bytes(b"Caf\xe9 \x805")  # "Café €5" in cp1252: not valid UTF-8
    assert extract_text(str(f), "txt", parsers) == "Café €5"


def test_utf16_with_a_byte_order_mark_decodes(tmp_path, parsers):
    f = tmp_path / "notepad.txt"
    f.write_bytes("Vakantiedagen: 25".encode("utf-16"))
    assert extract_text(str(f), "txt", parsers) == "Vakantiedagen: 25"


def test_a_truncated_utf16_file_is_reported_not_crashed_on(tmp_path, parsers):
    f = tmp_path / "cut.txt"
    f.write_bytes(b"\xff\xfeA\x00B")  # BOM, one full unit, one dangling byte
    with pytest.raises(ParseError, match="UTF-16"):
        extract_text(str(f), "txt", parsers)


def test_a_binary_file_with_a_text_extension_is_reported(tmp_path, parsers):
    f = tmp_path / "renamed.txt"
    f.write_bytes(b"MZ\x90\x00\x03\x00\x00\x00" + b"\x00" * 64)
    with pytest.raises(ParseError, match="not a text file"):
        extract_text(str(f), "txt", parsers)


def test_a_whitespace_only_file_is_empty_content(tmp_path, parsers):
    f = tmp_path / "blank.md"
    f.write_text("\n  \n\t\n", encoding="utf-8")
    with pytest.raises(EmptyContentError):
        extract_text(str(f), "md", parsers)


def test_a_file_above_its_own_byte_cap_is_rejected(tmp_path):
    parsers = ParsersConfig(extensions={"txt": ParserExtensionConfig(enabled=True, max_bytes_mb=1)})
    f = tmp_path / "huge.txt"
    f.write_bytes(b"a" * (1024 * 1024 + 1))
    with pytest.raises(ParseError, match="oversized"):
        extract_text(str(f), "txt", parsers)


def test_a_disabled_extension_is_not_parsed(tmp_path):
    parsers = ParsersConfig(extensions={"md": ParserExtensionConfig(enabled=False)})
    f = tmp_path / "off.md"
    f.write_text("# Off", encoding="utf-8")
    with pytest.raises(ParseError, match="no enabled parser"):
        extract_text(str(f), "md", parsers)


def test_both_extensions_have_a_parser_version():
    assert PARSER_VERSIONS["txt"] >= 1
    assert PARSER_VERSIONS["md"] >= 1
