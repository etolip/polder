"""Historical page revisions do not belong in the index.

Regression: a Confluence backup stores every revision of a page as its own
<object class="Page">, body included. The parser used to read them all. In a real
export most Page objects turned out to be revisions and only a few were live pages,
and those near-identical copies pushed the current page out of the top 4 when
searching.

The distinction: only a revision carries an `originalVersion` property that points
back at the live object. `contentStatus` cannot decide this on its own, because
revisions are 'current' too; that property only filters drafts and deleted pages.
"""

from __future__ import annotations

import logging
from pathlib import Path

from polder_agent_confluence.processor.xml_parser import parse_entities_xml


def _page(
    pid: str, body_id: str, *, status: str | None = "current", original: str | None = None
) -> str:
    status_prop = f'<property name="contentStatus">{status}</property>' if status else ""
    orig_prop = ""
    if original:
        orig_prop = f"""
    <property name="originalVersion" class="Page"
              package="com.atlassian.confluence.pages">
      <id name="id">{original}</id>
    </property>"""
    return f"""
  <object class="Page" package="com.atlassian.confluence.pages">
    <id name="id">{pid}</id>
    <property name="title">Create a signature</property>
    <property name="version">3</property>
    {status_prop}{orig_prop}
    <collection name="bodyContents" class="java.util.Collection">
      <element class="BodyContent" package="com.atlassian.confluence.core">
        <id name="id">{body_id}</id>
      </element>
    </collection>
  </object>
  <object class="BodyContent" package="com.atlassian.confluence.core">
    <id name="id">{body_id}</id>
    <property name="body"><![CDATA[<p>Step 1</p>]]></property>
  </object>"""


def _attachment(aid: str, *, status: str = "current", original: str | None = None) -> str:
    orig_prop = ""
    if original:
        orig_prop = f"""
    <property name="originalVersion" class="Attachment"
              package="com.atlassian.confluence.pages">
      <id name="id">{original}</id>
    </property>"""
    return f"""
  <object class="Attachment" package="com.atlassian.confluence.pages">
    <id name="id">{aid}</id>
    <property name="fileName">schema_v2.png</property>
    <property name="contentType">image/png</property>
    <property name="contentStatus">{status}</property>{orig_prop}
    <property name="containerContent" class="Page"
              package="com.atlassian.confluence.pages">
      <id name="id">10010001</id>
    </property>
  </object>"""


def _parse(tmp_path: Path, body: str):
    f = tmp_path / "entities.xml"
    f.write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<hibernate-generic datetime="2025-08-15">{body}\n</hibernate-generic>',
        encoding="utf-8",
    )
    return parse_entities_xml(f)


def test_only_the_live_page_is_kept(tmp_path):
    xml = (
        _page("10010001", "1")
        + _page("10010002", "2", original="10010001")
        + _page("10010005", "3", original="10010001")
    )
    export = _parse(tmp_path, xml)
    pages, page_body_ids = export.pages_by_id, export.page_body_ids
    assert list(pages) == ["10010001"]
    # The revisions leave no body link behind either.
    assert list(page_body_ids) == ["10010001"]


def test_drafts_and_deleted_pages_are_skipped(tmp_path):
    xml = (
        _page("10010001", "1")
        + _page("10010003", "2", status="draft")
        + _page("10010004", "3", status="deleted")
    )
    pages = _parse(tmp_path, xml).pages_by_id
    assert list(pages) == ["10010001"]


def test_a_missing_contentstatus_still_counts_as_live(tmp_path):
    """An unknown export shape must never filter the whole space away."""
    pages = _parse(tmp_path, _page("10010001", "1", status=None)).pages_by_id
    assert list(pages) == ["10010001"]


def test_superseded_attachment_revisions_are_skipped(tmp_path):
    xml = (
        _page("10010001", "1")
        + _attachment("20020001")
        + _attachment("20020002", original="20020001")
    )
    attachments = _parse(tmp_path, xml).attachments
    assert [a["attachment_id"] for a in attachments] == ["20020001"]


def test_filtering_everything_away_is_reported(tmp_path, caplog):
    """Only revisions left? Then we do not understand the export format."""
    xml = _page("10010002", "2", original="10010001")
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        pages = _parse(tmp_path, xml).pages_by_id
    assert pages == {}
    assert [r for r in caplog.records if "filtered out" in r.getMessage()]


def test_the_skip_counts_are_logged(tmp_path, caplog):
    xml = (
        _page("10010001", "1")
        + _page("10010002", "2", original="10010001")
        + _page("10010003", "3", status="draft")
    )
    with caplog.at_level(logging.INFO, logger="confluence.processor.xml_parser"):
        _parse(tmp_path, xml)
    line = next(r.getMessage() for r in caplog.records if "Parsed entities.xml" in r.getMessage())
    assert "pages=1" in line
    assert "1 page revisions" in line
    assert "1 non-current page" in line
