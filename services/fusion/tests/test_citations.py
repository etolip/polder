"""Tests for ``polder_fusion.citations``: parsing, validation, and stripping."""

from __future__ import annotations

import time

import pytest

from polder_fusion.citations import (
    MAX_CITATION_ID_LENGTH,
    is_citation_id,
    parse_citations,
    strip_invalid,
    validate,
)


def test_parse_citations_collects_positions_per_id() -> None:
    answer = "Foo [wiki-1] bar [issues-2] baz [wiki-1]."
    parsed = parse_citations(answer)
    by_id = {c.snippetId: c.positions for c in parsed}
    assert set(by_id) == {"wiki-1", "issues-2"}
    assert len(by_id["wiki-1"]) == 2
    assert len(by_id["issues-2"]) == 1
    # Positions point at the opening bracket of each marker.
    for pos in by_id["wiki-1"]:
        assert answer[pos] == "["


@pytest.mark.parametrize(
    "snippet_id",
    [
        "wiki-1",  # <agent>-<index>
        "filesystem-2-19",  # <agent>-<index>-<chunk>
        "issues-ABC-385-0",  # <agent>-<key segments>-<seq>
        "mail-archive-7",  # agent id with a hyphen
        "s3-docs-12",  # agent id with a digit
        "x-0",  # shortest agent id
    ],
)
def test_any_lowercase_agent_prefix_is_a_citation(snippet_id: str) -> None:
    assert is_citation_id(snippet_id)
    parsed = parse_citations(f"Text [{snippet_id}] more.")
    assert [c.snippetId for c in parsed] == [snippet_id]


@pytest.mark.parametrize(
    "token",
    [
        "note",  # no numeric tail
        "TODO",
        "1",  # bare number: the agent id is missing
        "Wiki-1",  # agent ids are lowercase
        "wiki-",  # empty tail
        "wiki-setup",  # prose with a hyphen
        "wiki-1a",  # tail must be numeric
        "wiki 1",  # whitespace
        "-wiki-1",  # must start with a letter
    ],
)
def test_bracketed_prose_is_not_a_citation(token: str) -> None:
    assert not is_citation_id(token)
    assert parse_citations(f"See [{token}] here.") == []


def test_parse_ignores_non_citation_brackets_among_real_ones() -> None:
    answer = "See [note], [TODO], [wiki-setup] but cite [wiki-1] and [filesystem-1-2]."
    parsed = parse_citations(answer)
    assert [c.snippetId for c in parsed] == ["wiki-1", "filesystem-1-2"]


def test_validate_splits_retrieved_and_unretrieved_ids() -> None:
    answer = "X [wiki-1] Y [issues-99] Z [files-3] W [new-agent-1]."
    parsed = parse_citations(answer)
    valid, invalid = validate(parsed, ["wiki-1", "files-3"])
    assert {c.snippetId for c in valid} == {"wiki-1", "files-3"}
    # Ids of an agent that returned nothing are just as invalid as unknown ids of a known one.
    assert invalid == ["issues-99", "new-agent-1"]


def test_validate_requires_an_exact_id_match() -> None:
    """A prefix or a near miss of a retrieved id is not that id."""
    parsed = parse_citations("[wiki-1-0] [wiki-10] [wiki-1]")
    valid, invalid = validate(parsed, ["wiki-1"])
    assert [c.snippetId for c in valid] == ["wiki-1"]
    assert invalid == ["wiki-1-0", "wiki-10"]


def test_strip_invalid_removes_only_unknown_markers() -> None:
    answer = "X [wiki-1] Y [issues-99] Z."
    cleaned = strip_invalid(answer, ["issues-99"])
    assert "[issues-99]" not in cleaned
    assert "[wiki-1]" in cleaned


def test_strip_invalid_noop_when_no_invalid_ids() -> None:
    answer = "X [wiki-1] Y."
    assert strip_invalid(answer, []) == answer


def test_strip_invalid_removes_compound_ids() -> None:
    answer = "X [filesystem-9-99] Y [issues-FAKE-1-0] Z [filesystem-2-19]."
    cleaned = strip_invalid(answer, ["filesystem-9-99", "issues-FAKE-1-0"])
    assert "[filesystem-9-99]" not in cleaned
    assert "[issues-FAKE-1-0]" not in cleaned
    assert "[filesystem-2-19]" in cleaned


def test_strip_invalid_leaves_prose_brackets_alone() -> None:
    answer = "Step [note] and [wiki-setup] [wiki-1]."
    assert strip_invalid(answer, ["note", "wiki-setup"]) == answer


def test_id_shaped_prose_is_treated_as_a_citation() -> None:
    """Documented trade-off: ``[stage-1]`` has the shape of a snippet id. When it was not
    retrieved it is reported and stripped, the safe side for an unverifiable citation."""
    answer = "First [stage-1], then cite [wiki-7]."
    parsed = parse_citations(answer)
    _, invalid = validate(parsed, ["wiki-7"])
    assert invalid == ["stage-1"]
    assert strip_invalid(answer, invalid) == "First , then cite [wiki-7]."


def test_overlong_tokens_are_not_citations() -> None:
    token = "wiki-" + "1" * MAX_CITATION_ID_LENGTH
    assert not is_citation_id(token)
    assert parse_citations(f"[{token}]") == []


def test_adversarial_input_is_parsed_in_linear_time() -> None:
    """Model output is shaped by retrieved text; a crafted bracket must not stall the loop."""
    answer = "[a" + "-1" * 50_000 + "x] [wiki-1]"
    started = time.perf_counter()
    parsed = parse_citations(answer)
    strip_invalid(answer, ["wiki-2"])
    assert time.perf_counter() - started < 1.0
    assert [c.snippetId for c in parsed] == ["wiki-1"]
