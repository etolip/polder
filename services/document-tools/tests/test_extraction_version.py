"""Audit-trail test: every result echoes the extraction version."""

from __future__ import annotations


def test_response_carries_extraction_version_one(run_pdf):
    body = run_pdf(["Country of origin: Germany"], timeout=10)
    assert body["status"] == "done", body
    assert body["result"]["extractionVersion"] == 1
