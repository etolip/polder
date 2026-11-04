"""Labels and page hierarchy from the export.

Motivation: a page can contain the word "mail" zero times and still carry a "mail" label
and sit under the "Mail setup" page. Both signals are present in entities.xml and have to
be read.

Shapes as written by a Confluence Server export:
  Label      name + namespace
  Labelling  label -> Label, content -> Page (or SpaceDescription)
  Page       parent -> Page
"""

from __future__ import annotations

import logging
from pathlib import Path

from polder_agent_confluence.processor.xml_parser import parse_entities_xml


def _page(pid: str, title: str, *, parent: str | None = None) -> str:
    parent_prop = ""
    if parent:
        parent_prop = f"""
    <property name="parent" class="Page" package="com.atlassian.confluence.pages">
      <id name="id">{parent}</id>
    </property>"""
    return f"""
  <object class="Page" package="com.atlassian.confluence.pages">
    <id name="id">{pid}</id>
    <property name="title">{title}</property>
    <property name="contentStatus">current</property>{parent_prop}
  </object>"""


def _label(lid: str, name: str, namespace: str = "global") -> str:
    return f"""
  <object class="Label" package="com.atlassian.confluence.labels">
    <id name="id">{lid}</id>
    <property name="name">{name}</property>
    <property name="namespace">{namespace}</property>
  </object>"""


def _labelling(lid: str, page_id: str, content_class: str = "Page") -> str:
    return f"""
  <object class="Labelling" package="com.atlassian.confluence.labels">
    <id name="id">9{lid}</id>
    <property name="label" class="Label" package="com.atlassian.confluence.labels">
      <id name="id">{lid}</id>
    </property>
    <property name="content" class="{content_class}"
              package="com.atlassian.confluence.pages">
      <id name="id">{page_id}</id>
    </property>
  </object>"""


def _parse(tmp_path: Path, body: str):
    f = tmp_path / "entities.xml"
    f.write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<hibernate-generic>{body}\n</hibernate-generic>',
        encoding="utf-8",
    )
    return parse_entities_xml(f)


# --- labels ---------------------------------------------------------------


def test_labels_land_on_their_page(tmp_path):
    xml = (
        _page("10010001", "Create a signature")
        + _label("1", "mail")
        + _labelling("1", "10010001")
        + _label("2", "signature")
        + _labelling("2", "10010001")
    )
    assert _parse(tmp_path, xml).labels_by_page == {"10010001": ["mail", "signature"]}


def test_personal_labels_are_ignored(tmp_path):
    """Namespace 'my' is somebody's personal bookmark, not content."""
    xml = (
        _page("10010001", "t")
        + _label("1", "mail")
        + _labelling("1", "10010001")
        + _label("2", "readme", namespace="my")
        + _labelling("2", "10010001")
    )
    assert _parse(tmp_path, xml).labels_by_page == {"10010001": ["mail"]}


def test_plugin_namespaces_are_ignored(tmp_path):
    ns = "com.atlassian.confluence.plugins.blueprints:retrospectives-blueprint"
    xml = (
        _page("10010001", "t")
        + _label("1", "retrospective", namespace=ns)
        + _labelling("1", "10010001")
    )
    assert _parse(tmp_path, xml).labels_by_page == {}


def test_team_labels_are_kept(tmp_path):
    xml = (
        _page("10010001", "t")
        + _label("1", "infra", namespace="team")
        + _labelling("1", "10010001")
    )
    assert _parse(tmp_path, xml).labels_by_page == {"10010001": ["infra"]}


def test_a_label_on_the_space_description_is_not_a_page_label(tmp_path):
    xml = (
        _page("10010001", "t")
        + _label("1", "mail")
        + _labelling("1", "10010001", content_class="SpaceDescription")
    )
    assert _parse(tmp_path, xml).labels_by_page == {}


def test_labels_of_a_filtered_page_are_dropped(tmp_path):
    """A revision was filtered out; its labels must not linger."""
    revision = _page("10010002", "t").replace(
        '<property name="contentStatus">current</property>',
        '<property name="contentStatus">current</property>'
        '<property name="originalVersion" class="Page">'
        '<id name="id">10010001</id></property>',
    )
    xml = revision + _label("1", "mail") + _labelling("1", "10010002")
    assert _parse(tmp_path, xml).labels_by_page == {}


def test_labels_without_a_landing_page_are_reported(tmp_path, caplog):
    """The warning has to say WHICH of the three causes it was."""
    xml = _page("10010001", "t") + _label("1", "mail") + _labelling("1", "99999999")
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        assert _parse(tmp_path, xml).labels_by_page == {}
    msg = next(r.getMessage() for r in caplog.records if "no label" in r.getMessage().lower())
    assert "global=1" in msg
    assert "1 on a page that is not in the index" in msg


def test_the_warning_names_the_personal_namespace(tmp_path, caplog):
    xml = (
        _page("10010001", "t") + _label("1", "readme", namespace="my") + _labelling("1", "10010001")
    )
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        _parse(tmp_path, xml)
    msg = next(r.getMessage() for r in caplog.records if "no label" in r.getMessage().lower())
    assert "my=1" in msg


def test_the_warning_names_a_labelling_on_non_page_content(tmp_path, caplog):
    xml = (
        _page("10010001", "t")
        + _label("1", "mail")
        + _labelling("1", "10010001", content_class="SpaceDescription")
    )
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        _parse(tmp_path, xml)
    msg = next(r.getMessage() for r in caplog.records if "no label" in r.getMessage().lower())
    assert "1 labelling(s) on non-page content" in msg


# --- hierarchy -----------------------------------------------------------


def test_ancestors_run_from_root_to_parent(tmp_path):
    xml = (
        _page("1", "Handbook")
        + _page("2", "Mail setup", parent="1")
        + _page("3", "Create a signature", parent="2")
    )
    assert _parse(tmp_path, xml).ancestors_by_page["3"] == ["Handbook", "Mail setup"]


def test_a_page_without_a_parent_has_no_chain(tmp_path):
    assert _parse(tmp_path, _page("1", "Handbook")).ancestors_by_page == {}


def test_the_chain_stops_at_a_parent_that_is_not_live(tmp_path):
    """Half a breadcrumb beats a wrong one."""
    xml = _page("3", "Create a signature", parent="99999999")
    assert _parse(tmp_path, xml).ancestors_by_page == {}


def test_a_cycle_does_not_hang_the_ingest(tmp_path):
    xml = _page("1", "A", parent="2") + _page("2", "B", parent="1")
    ancestors = _parse(tmp_path, xml).ancestors_by_page
    assert ancestors["1"] == ["B"]
    assert ancestors["2"] == ["A"]


def test_a_page_that_is_its_own_parent_is_ignored(tmp_path):
    assert _parse(tmp_path, _page("1", "A", parent="1")).ancestors_by_page == {}


def test_a_deep_chain_is_capped(tmp_path, caplog):
    xml = "".join(_page(str(i), f"N{i}", parent=str(i - 1) if i else None) for i in range(40))
    with caplog.at_level(logging.WARNING, logger="confluence.processor.xml_parser"):
        ancestors = _parse(tmp_path, xml).ancestors_by_page
    assert len(ancestors["39"]) == 20
    assert [r for r in caplog.records if "Ancestor chain" in r.getMessage()]


def test_the_counts_are_logged(tmp_path, caplog):
    xml = (
        _page("1", "Mail setup")
        + _page("2", "Create a signature", parent="1")
        + _label("1", "mail")
        + _labelling("1", "2")
    )
    with caplog.at_level(logging.INFO, logger="confluence.processor.xml_parser"):
        _parse(tmp_path, xml)
    line = next(r.getMessage() for r in caplog.records if "Parsed entities.xml" in r.getMessage())
    assert "labels=1" in line
    assert "with-parent=1" in line
