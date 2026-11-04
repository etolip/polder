"""End-to-end extraction tests: upload synthesized PDFs and poll the job."""

from __future__ import annotations

import logging
import sys
from pathlib import Path

import pytest

from polder_document_tools.extractors import pdf_origin


def test_explicit_country_of_origin_germany(run_pdf):
    body = run_pdf(["Product datasheet", "Country of origin: Germany", "Other notes"])
    assert body["status"] == "done", body
    result = body["result"]
    assert result["toolId"] == "pdf-origin"
    assert "DE" in result["payload"]["originCountries"]
    assert result["extractionVersion"] == 1
    assert result["evidence"]
    assert result["bestConfidence"] > 0


def test_multi_country_table_line(run_pdf):
    body = run_pdf(
        [
            "List of ingredients",
            "Salt China; Germany; Denmark; United Kingdom; Netherlands",
        ]
    )
    assert body["status"] == "done", body
    found = set(body["result"]["payload"]["originCountries"])
    # The United Kingdom is reported as GB, its ISO 3166-1 alpha-2 code.
    assert {"CN", "DE", "DK", "GB", "NL"}.issubset(found)


def test_country_of_dispatch_label(run_pdf):
    body = run_pdf(["Country of dispatch: France"])
    assert body["status"] == "done", body
    assert body["result"]["payload"]["dispatchCountries"] == ["FR"]


def test_only_sender_block_with_postcode(run_pdf):
    # The company suffix is avoided on purpose: "BV", "AB", and so on are valid ISO 3166-1
    # alpha-2 codes (Bouvet Island, ...), and the extractor's raw-ISO2 regex would match them
    # as countries, a known behavior we don't want to mask in this test.
    # The labels are Dutch on purpose: the extractor must read documents in that language.
    body = run_pdf(
        [
            "Contactgegevens",
            "Bedrijfsnaam: Voorbeeld Onderneming",
            "Adres: Kerkstraat 1",
            "Postcode: 1234 XY",
            "Plaats: Amsterdam",
        ]
    )
    assert body["status"] == "done", body
    payload = body["result"]["payload"]
    # No explicit origin label, so no origin countries.
    assert payload["originCountries"] == []
    # The sender and dispatch country is inferred from the postcode.
    assert "NL" in payload["dispatchCountries"]


def test_no_country_anywhere(run_pdf):
    body = run_pdf(["A short document with no countries", "Just a placeholder line."])
    assert body["status"] == "done", body
    payload = body["result"]["payload"]
    assert payload["originCountries"] == []
    assert payload["dispatchCountries"] == []


# Deliberate multilingual fixtures: the label vocabulary of the extractor covers Dutch, German,
# French, and Spanish documents, and these cases guard it.
@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ("Land van oorsprong: Duitsland", "DE"),
        ("Herkunftsland: Deutschland", "DE"),
        ("Pays d’origine : France", "FR"),  # noqa: RUF001 - typographic apostrophe
        ("País de origen: España", "ES"),
    ],
)
def test_origin_labels_in_other_languages(run_pdf, line, expected):
    body = run_pdf([line])
    assert body["status"] == "done", body
    assert expected in body["result"]["payload"]["originCountries"]


def test_dispatch_label_in_another_language(run_pdf):
    body = run_pdf(["Land van verzending: Nederland"])
    assert body["status"] == "done", body
    assert body["result"]["payload"]["dispatchCountries"] == ["NL"]


def test_ocr_without_the_ocr_extra_degrades_quietly(monkeypatch, caplog, tmp_path: Path):
    # A ``None`` entry makes ``import pytesseract`` raise ImportError, installed or not.
    monkeypatch.setitem(sys.modules, "pytesseract", None)
    with caplog.at_level(logging.WARNING, logger=pdf_origin.logger.name):
        assert pdf_origin.ocr_pdf_pages_if_needed(tmp_path / "unused.pdf") is None
    assert any(record.getMessage() == "ocr_unavailable" for record in caplog.records)
