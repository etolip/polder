"""Unit tests for the shared document context."""

from __future__ import annotations

from typing import Any

import pytest

from polder_sdk.document_context import CONTEXT_FIELD, DocumentContext, context_from_record


def test_fields_are_stripped_deduplicated_and_keep_order() -> None:
    ctx = DocumentContext(
        labels=(" Email ", "signature", "email", "", "  "),
        ancestors=("Root", "Mail", "root"),
        kinds=("page",),
    )
    assert ctx.labels == ("Email", "signature")
    assert ctx.ancestors == ("Root", "Mail")
    assert ctx.kinds == ("page",)


def test_empty_context_is_falsy() -> None:
    assert not DocumentContext()
    assert not DocumentContext(labels=("", " "))
    assert DocumentContext(kinds=("pdf",))


def test_as_metadata_omits_empty_fields() -> None:
    assert DocumentContext().as_metadata() == {}
    assert DocumentContext(labels=("a",), kinds=("b",)).as_metadata() == {
        "labels": ["a"],
        "kinds": ["b"],
    }


def test_metadata_round_trip() -> None:
    ctx = DocumentContext(labels=("x", "y"), ancestors=("root", "parent"), kinds=("pdf",))
    assert DocumentContext.from_metadata(ctx.as_metadata()) == ctx


@pytest.mark.parametrize("meta", [None, "labels", 42, ["labels"]])
def test_from_metadata_tolerates_non_dict(meta: Any) -> None:
    assert DocumentContext.from_metadata(meta) == DocumentContext()


def test_from_metadata_tolerates_odd_field_types() -> None:
    ctx = DocumentContext.from_metadata(
        {"labels": "single", "ancestors": 7, "kinds": {"not": "a list"}}
    )
    assert ctx == DocumentContext(labels=("single",))


def test_from_metadata_accepts_tuples_and_skips_none_items() -> None:
    ctx = DocumentContext.from_metadata({"labels": ("a", None, "b")})
    assert ctx.labels == ("a", "b")


def test_header_line_contains_labels_only() -> None:
    ctx = DocumentContext(labels=("email", "signature"), ancestors=("Mail",))
    assert ctx.header_line() == "Labels: email, signature"
    assert DocumentContext(ancestors=("Mail",)).header_line() == ""


def test_context_from_record() -> None:
    record = {"chunk": "text", CONTEXT_FIELD: {"labels": ["email"]}}
    assert context_from_record(record) == DocumentContext(labels=("email",))
    assert context_from_record({"chunk": "text"}) == DocumentContext()
    assert context_from_record(None) == DocumentContext()
