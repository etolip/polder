"""Unit tests for paragraph splitting and chunking."""

from __future__ import annotations

from itertools import pairwise

import pytest

from polder_sdk.chunking import chunk_paragraphs, split_paragraph


def _words(n: int, word: str = "lorem") -> str:
    return " ".join([word] * n)


class TestSplitParagraph:
    def test_empty_text_yields_no_pieces(self) -> None:
        assert split_paragraph("", 100) == []

    def test_text_that_fits_comes_back_unchanged(self) -> None:
        assert split_paragraph("short text", 100) == ["short text"]
        assert split_paragraph("x" * 100, 100) == ["x" * 100]

    @pytest.mark.parametrize("max_chars", [0, -1])
    def test_non_positive_max_chars_disables_splitting(self, max_chars: int) -> None:
        text = _words(200)
        assert split_paragraph(text, max_chars) == [text]

    def test_without_overlap_no_text_is_lost(self) -> None:
        text = _words(300)
        pieces = split_paragraph(text, 250)
        assert len(pieces) > 1
        assert "".join(pieces) == text
        assert all(len(p) <= 250 for p in pieces)

    def test_breaks_at_whitespace_not_mid_word(self) -> None:
        text = _words(300)
        for piece in split_paragraph(text, 250):
            assert set(piece.split()) == {"lorem"}

    def test_falls_back_to_hard_cut_without_whitespace(self) -> None:
        pieces = split_paragraph("a" * 1000, 300)
        assert [len(p) for p in pieces] == [300, 300, 300, 100]

    def test_overlap_repeats_the_tail_of_the_previous_piece(self) -> None:
        text = "".join(chr(ord("a") + i % 26) for i in range(1000))
        pieces = split_paragraph(text, 300, overlap=50)
        assert len(pieces) > 1
        for previous, following in pairwise(pieces):
            assert previous[-50:] == following[:50]
        assert pieces[0] == text[:300]
        assert text.endswith(pieces[-1])

    def test_overlap_is_capped_at_a_third_of_max_chars(self) -> None:
        text = "b" * 1000
        capped = split_paragraph(text, 300, overlap=10_000)
        assert capped == split_paragraph(text, 300, overlap=100)
        assert len(capped) < 10

    def test_negative_overlap_is_treated_as_zero(self) -> None:
        text = _words(300)
        assert split_paragraph(text, 250, overlap=-5) == split_paragraph(text, 250)


class TestChunkParagraphs:
    def test_splits_on_blank_lines_strips_and_drops_empty(self) -> None:
        text = "  first paragraph \n\n\n\nsecond\nstill second\n\n   \n\nthird  "
        assert chunk_paragraphs(text, 500) == ["first paragraph", "second\nstill second", "third"]

    def test_empty_text(self) -> None:
        assert chunk_paragraphs("", 500) == []

    def test_long_paragraph_is_split_not_truncated(self) -> None:
        long = _words(200)
        chunks = chunk_paragraphs(f"intro\n\n{long}", 300)
        assert chunks[0] == "intro"
        assert len(chunks) > 2
        assert "".join(chunks[1:]) == long

    def test_max_chars_below_useful_split_truncates(self) -> None:
        assert chunk_paragraphs("x" * 500, 150) == ["x" * 150]

    def test_non_positive_max_chars_keeps_paragraphs_whole(self) -> None:
        long = _words(500)
        assert chunk_paragraphs(f"{long}\n\nnext", 0) == [long, "next"]

    def test_overlap_is_forwarded(self) -> None:
        long = "c" * 1000
        assert chunk_paragraphs(long, 300, overlap=50) == split_paragraph(long, 300, overlap=50)


def test_pack_chunks_merges_short_consecutive_pieces() -> None:
    from polder_sdk.chunking import pack_chunks

    lines = ["Checklist", "Day 1: laptop", "Day 1: password", "Week 1: training"]
    assert pack_chunks(lines, 1000) == ["\n\n".join(lines)]


def test_pack_chunks_respects_the_limit_and_keeps_order() -> None:
    from polder_sdk.chunking import pack_chunks

    pieces = ["a" * 40, "b" * 40, "c" * 40]
    assert pack_chunks(pieces, 82) == ["a" * 40 + "\n\n" + "b" * 40, "c" * 40]


def test_pack_chunks_never_splits_a_long_piece() -> None:
    from polder_sdk.chunking import pack_chunks

    pieces = ["short", "x" * 500, "tail"]
    assert pack_chunks(pieces, 100) == ["short", "x" * 500, "tail"]


def test_pack_chunks_disabled_returns_a_copy() -> None:
    from polder_sdk.chunking import pack_chunks

    pieces = ["one", "two"]
    result = pack_chunks(pieces, 0)
    assert result == pieces
    assert result is not pieces


def test_chunk_paragraphs_packs_a_word_style_list() -> None:
    from polder_sdk.chunking import chunk_paragraphs

    text = "Onboarding\n\nDay 1: collect your laptop.\n\nWeek 1: complete the training."
    assert chunk_paragraphs(text, 2000, 200) == [
        "Onboarding",
        "Day 1: collect your laptop.",
        "Week 1: complete the training.",
    ]
    assert chunk_paragraphs(text, 2000, 200, pack_chars=1200) == [text]
