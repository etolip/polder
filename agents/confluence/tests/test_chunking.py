"""Splitting paragraphs instead of truncating them.

`para[:chunk_max_chars]` threw away the tail of every long paragraph. The shared
`polder_sdk.chunking` helpers split long paragraphs on whitespace instead, so no text is
lost.
"""

from __future__ import annotations

from polder_sdk.chunking import chunk_paragraphs, split_paragraph


def test_a_short_paragraph_is_returned_unchanged() -> None:
    assert split_paragraph("short", 2000) == ["short"]


def test_nothing_is_thrown_away() -> None:
    """The whole reason for this module."""
    text = " ".join(f"word{i}" for i in range(600))
    pieces = split_paragraph(text, 500, overlap=0)
    assert len(pieces) > 1
    assert "".join(pieces).replace(" ", "") == text.replace(" ", "")


def test_every_piece_respects_the_ceiling() -> None:
    text = " ".join(f"word{i}" for i in range(600))
    assert all(len(p) <= 500 for p in split_paragraph(text, 500))


def test_pieces_break_on_whitespace() -> None:
    text = " ".join(f"word{i}" for i in range(600))
    for piece in split_paragraph(text, 500):
        assert not piece.endswith("wor")  # no cut in the middle of a word


def test_a_hard_cut_when_there_is_no_space() -> None:
    """A long run without spaces must not cause an infinite loop."""
    pieces = split_paragraph("x" * 1200, 500)
    assert len(pieces) == 3
    assert "".join(pieces) == "x" * 1200


def test_overlap_repeats_the_seam() -> None:
    """Without overlap, a list of steps breaks exactly between two steps."""
    text = " ".join(f"step{i}" for i in range(200))
    plain = split_paragraph(text, 400, overlap=0)
    lapped = split_paragraph(text, 400, overlap=100)
    assert len(lapped) >= len(plain)
    assert lapped[1].split()[0] in plain[0]


def test_overlap_is_capped_so_it_always_terminates() -> None:
    text = "a " * 2000
    assert len(split_paragraph(text, 300, overlap=10_000)) < 100


def test_zero_max_chars_means_do_not_split() -> None:
    assert split_paragraph("some text", 0) == ["some text"]


def test_empty_input() -> None:
    assert split_paragraph("", 500) == []
    assert chunk_paragraphs("", 500) == []


# --- document level --------------------------------------------------------


def test_paragraphs_split_on_blank_lines() -> None:
    assert chunk_paragraphs("one\n\ntwo\n\n\n  \n\nthree", 2000) == ["one", "two", "three"]


def test_a_long_paragraph_becomes_several_chunks() -> None:
    long = " ".join(f"word{i}" for i in range(400))
    out = chunk_paragraphs(f"short\n\n{long}", 500)
    assert out[0] == "short"
    assert len(out) > 2


def test_the_old_behaviour_is_gone() -> None:
    """Previously exactly one truncated piece was left."""
    long = " ".join(f"word{i}" for i in range(400))
    out = chunk_paragraphs(long, 500)
    assert len(out) > 1
    assert sum(len(p) for p in out) > 500
