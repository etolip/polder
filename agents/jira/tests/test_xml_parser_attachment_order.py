"""Attachments may appear before their issue in the export.

Regression test. The parser used to resolve an attachment's issue key on the spot, assuming
that attachments follow their issues in the backup. In real exports it can be the other way
around: every FileAttachment element can come before the first Issue element. Then
`issue_id_to_key` is still empty and every attachment disappears without a single log line.

Element order in a Jira backup is not a contract. Fixtures that always put the attachment
after the issue keep the suite green while production ingests nothing, so these tests cover
both orders.
"""

from __future__ import annotations

import logging
from pathlib import Path

from polder_agent_jira.processor.xml_parser import parse_entities_xml

_ISSUE = """
  <Issue id="10001" key="PROJ-1" project="20" summary="Outage"
         status="1" type="1" created="2026-01-01" updated="2026-01-02"/>"""

_ATTACHMENT = """
  <FileAttachment id="30001" issue="10001" filename="screenshot.png"
                  mimetype="image/png" filesize="4096"/>"""

_PROJECT = """
  <Project id="20" key="PROJ" name="General project" lead="x"/>"""


def _parse(tmp_path: Path, body: str):
    f = tmp_path / "entities.xml"
    f.write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<entity-engine-xml>{body}\n</entity-engine-xml>',
        encoding="utf-8",
    )
    return parse_entities_xml(f)


def test_attachment_after_issue(tmp_path: Path) -> None:
    """The order the fixtures always used."""
    snap = _parse(tmp_path, _PROJECT + _ISSUE + _ATTACHMENT)
    assert [a["attachment_id"] for a in snap.attachments["PROJ-1"]] == ["30001"]


def test_attachment_before_issue(tmp_path: Path) -> None:
    """The order of a real export: this is where it went wrong."""
    snap = _parse(tmp_path, _PROJECT + _ATTACHMENT + _ISSUE)
    assert [a["attachment_id"] for a in snap.attachments["PROJ-1"]] == ["30001"]


def test_the_project_id_resolves_in_both_orders(tmp_path: Path) -> None:
    """Needed for the ZIP path attachments/<project>/<issue>/<id>."""
    for body in (_PROJECT + _ISSUE + _ATTACHMENT, _PROJECT + _ATTACHMENT + _ISSUE):
        snap = _parse(tmp_path, body)
        assert snap.attachments["PROJ-1"][0]["project_id"] == "20"


def test_an_attachment_without_its_issue_is_reported(tmp_path: Path, caplog) -> None:
    with caplog.at_level(logging.WARNING, logger="jira.processor.xml_parser"):
        snap = _parse(
            tmp_path,
            _PROJECT + _ISSUE + _ATTACHMENT.replace('issue="10001"', 'issue="99999"'),
        )
    assert snap.attachments == {}
    assert [r for r in caplog.records if "not in this export" in r.getMessage()]


def test_an_export_without_attachments_says_so(tmp_path: Path, caplog) -> None:
    """A different cause, a different message: they call for different fixes."""
    with caplog.at_level(logging.WARNING, logger="jira.processor.xml_parser"):
        _parse(tmp_path, _PROJECT + _ISSUE)
    msg = next(r.getMessage() for r in caplog.records if "FileAttachment" in r.getMessage())
    assert "exported without attachments" in msg


def test_the_count_reaches_the_log(tmp_path: Path, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="jira.processor.xml_parser"):
        _parse(tmp_path, _PROJECT + _ATTACHMENT + _ISSUE)
    line = next(r.getMessage() for r in caplog.records if "parsed entities.xml" in r.getMessage())
    assert "1 attachments" in line
