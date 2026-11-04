"""Attachment->page linkage across Confluence export dialects.

Regression: a real Confluence Server export stores the attachment->page link as
property name="containerContent" (Confluence >= ~5.7), which the parser did not
recognize. Every attachment came out with page_id=None, so no per-page image
lookup was built, no image markers were injected and every images[] stayed
empty, while synthetic fixtures that used the older "container" name kept
passing.
"""

from __future__ import annotations

import logging
from pathlib import Path

from polder_agent_confluence.processor.xml_parser import parse_entities_xml


def _entities_xml(link_property: str | None) -> str:
    link = ""
    if link_property is not None:
        link = f"""
            <property name="{link_property}" class="Page"
                      package="com.atlassian.confluence.pages">
              <id name="id">10010001</id>
            </property>"""
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<hibernate-generic datetime="2025-08-15">
  <object class="Page" package="com.atlassian.confluence.pages">
    <id name="id">10010001</id>
    <property name="title">Create a signature</property>
    <collection name="bodyContents" class="java.util.Collection">
      <element class="BodyContent" package="com.atlassian.confluence.core">
        <id name="id">1</id>
      </element>
    </collection>
  </object>
  <object class="BodyContent" package="com.atlassian.confluence.core">
    <id name="id">1</id>
    <property name="body"><![CDATA[<p>Step 1</p>]]></property>
  </object>
  <object class="Attachment" package="com.atlassian.confluence.pages">
    <id name="id">20020001</id>
    <property name="fileName">image2025-11-28_13-46-54.png</property>
    <property name="contentType">image/png</property>{link}
  </object>
</hibernate-generic>"""


def _parse(tmp_path: Path, xml: str):
    f = tmp_path / "entities.xml"
    f.write_text(xml, encoding="utf-8")
    return parse_entities_xml(f)


def test_containercontent_link_is_recognized(tmp_path):
    # The shape the real Confluence Server export uses (>= ~5.7).
    attachments = _parse(tmp_path, _entities_xml("containerContent")).attachments
    assert len(attachments) == 1
    assert attachments[0]["page_id"] == "10010001"
    assert attachments[0]["attachment_id"] == "20020001"
    assert attachments[0]["file_name"] == "image2025-11-28_13-46-54.png"


def test_legacy_container_link_still_works(tmp_path):
    attachments = _parse(tmp_path, _entities_xml("container")).attachments
    assert attachments[0]["page_id"] == "10010001"


def test_unknown_link_property_warns_with_the_seen_names(tmp_path, caplog):
    # A future rename must never fail silently: the parser reports the
    # property names it actually saw (schema, never content).
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        attachments = _parse(tmp_path, _entities_xml("containerContentV2")).attachments
    assert attachments[0]["page_id"] is None
    warnings = [r for r in caplog.records if "page link" in r.getMessage()]
    assert len(warnings) == 1
    assert "containerContentV2" in warnings[0].getMessage()


def test_no_warning_when_links_resolve(tmp_path, caplog):
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        _parse(tmp_path, _entities_xml("containerContent"))
    assert not [r for r in caplog.records if "page link" in r.getMessage()]
