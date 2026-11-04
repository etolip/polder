"""Confluence XML and HTML export parser.

Supports two export types:
- XML export (entities.xml present): structured page and attachment data
- HTML export (fallback): scan of the .html files in the unzipped ZIP
"""

import logging
import os
import xml.etree.ElementTree as ET
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger("confluence.processor.xml_parser")


def _is_historical(obj) -> bool:
    """Is this object a superseded revision rather than the live content?

    Confluence marks a revision by pointing it back at the object it came
    from: ``<property name="originalVersion" class="Page"><id …/></property>``.
    The live page carries no such property. Both pages and attachments follow
    this pattern.
    """
    return any(prop.attrib.get("name") == "originalVersion" for prop in obj.findall("{*}property"))


def _is_current(props: dict[str, str]) -> bool:
    """Is this object live content rather than a draft or a deleted page?

    A *missing* ``contentStatus`` counts as current on purpose. Every export
    seen so far fills it in, but an export shape that does not must degrade
    into "index it" — dropping the whole space over an absent property is the
    worse failure by far, and ``originalVersion`` already does the heavy
    lifting of separating revisions from live content.
    """
    status = (props.get("contentStatus") or "").strip().lower()
    return status in ("", "current")


@dataclass(frozen=True)
class ParsedExport:
    """Everything one entities.xml yields, in one object.

    A dataclass rather than a tuple: the parser grew from four return values to
    six with the label and hierarchy support, and positional unpacking of six
    values is a bug waiting to happen.

    Attributes:
        pages_by_id: ``{page_id: title}`` for live pages only.
        body_map: ``{bodycontent_id: html}``.
        page_body_ids: ``{page_id: [bodycontent_id, ...]}``.
        attachments: ``{attachment_id, page_id, file_name, content_type}``.
        labels_by_page: ``{page_id: [label, ...]}`` — only pages that have any.
        ancestors_by_page: ``{page_id: [title, ...]}`` from root to direct
            parent, so it reads like a breadcrumb.
    """

    pages_by_id: dict[str, str]
    body_map: dict[str, str]
    page_body_ids: dict[str, list[str]]
    attachments: list[dict]
    labels_by_page: dict[str, list[str]]
    ancestors_by_page: dict[str, list[str]]


def parse_entities_xml(entities_xml_path: str | Path) -> ParsedExport:
    """Parse Confluence entities.xml export."""
    tree = ET.parse(str(entities_xml_path))
    root = tree.getroot()

    pages_by_id: dict[str, str] = {}
    body_map: dict[str, str] = {}
    page_body_ids: dict[str, list[str]] = {}
    attachments: list[dict] = []
    parent_of: dict[str, str] = {}

    def _props(obj) -> dict[str, str]:
        out: dict[str, str] = {}
        for prop in obj.findall("{*}property"):
            name = prop.attrib.get("name")
            if not name:
                continue
            out[name] = prop.text or ""
        return out

    # BodyContent
    for obj in root.findall(".//{*}object"):
        cls = obj.attrib.get("class", "")
        if cls.endswith("BodyContent"):
            bcid = obj.findtext("{*}id")
            if not bcid:
                continue
            p = _props(obj)
            body_map[bcid] = p.get("body") or ""

    # Page (title + bodyContents)
    #
    # A Confluence backup stores every *revision* of a page as its own
    # <object class="Page">, body included. Only the live page lacks an
    # `originalVersion` property; every historical revision points back at it
    # through one. Ingesting them all is not a small inefficiency: in a real
    # export the large majority of Page objects can be revisions, with only a
    # small fraction live pages. Those near-identical copies then outrank the
    # real page at query time: a live page lost its top-4 spot to eight byte-
    # identical copies of an obsolete revision.
    #
    # `contentStatus` cannot carry this decision on its own: revisions are
    # 'current' too. It only separates drafts and deleted pages, which have no
    # place in the index either.
    n_historical = n_not_current = 0
    for obj in root.findall(".//{*}object"):
        cls = obj.attrib.get("class", "")
        if cls.endswith("Page"):
            pid = obj.findtext("{*}id")
            if not pid:
                continue
            p = _props(obj)
            if _is_historical(obj):
                n_historical += 1
                continue
            if not _is_current(p):
                n_not_current += 1
                continue
            title = p.get("title") or pid
            pages_by_id[pid] = title

            # The hierarchy above a page is a retrieval signal in its own
            # right: a page titled "Create a signature" can sit under "Mail
            # client" and never say the word itself. Collect the raw edge here;
            # the chain is resolved once every live page is known.
            for prop in obj.findall("{*}property"):
                if prop.attrib.get("name") == "parent":
                    parent_id = prop.findtext(".//{*}id")
                    if parent_id and parent_id != pid:
                        parent_of[pid] = parent_id
                    break

            ids: list[str] = []
            for coll in obj.findall('.//{*}collection[@name="bodyContents"]'):
                for elem in coll.findall(".//{*}element"):
                    bid = elem.findtext("{*}id")
                    if bid:
                        ids.append(bid)
            page_body_ids[pid] = ids

    # Attachment. The attachment->page link property has been renamed across
    # Confluence versions: "containerContent" since ~5.7 (attachments became
    # ContentEntityObjects), "container"/"content"/"page"/"parent" before
    # that. Missing a variant is silent and catastrophic downstream — no
    # page link means no per-page image lookup, no image markers, no images[] —
    # so unknown property names are surfaced in a WARNING below.
    _PAGE_LINK_PROPS = ("containerContent", "container", "page", "content", "parent")
    seen_prop_names: set[str] = set()
    unlinked = 0
    n_att_historical = n_att_not_current = 0
    for obj in root.findall(".//{*}object"):
        cls = obj.attrib.get("class", "")
        if cls.endswith("Attachment"):
            aid = obj.findtext("{*}id")
            p = _props(obj)

            # Attachments are versioned exactly like pages: a re-upload leaves
            # the older revision behind as its own object. Keeping them would
            # harvest the same screenshot several times and let a superseded
            # image win the per-page lookup on file name.
            if _is_historical(obj):
                n_att_historical += 1
                continue
            if not _is_current(p):
                n_att_not_current += 1
                continue

            file_name = p.get("fileName") or p.get("title") or p.get("name") or aid
            content_type = p.get("contentType") or p.get("mimeType") or ""

            page_id = None
            for prop in obj.findall("{*}property"):
                seen_prop_names.add(prop.attrib.get("name", ""))
                if prop.attrib.get("name") in _PAGE_LINK_PROPS:
                    ref_id = prop.findtext(".//{*}id")
                    if ref_id:
                        page_id = ref_id
                        break
            if page_id is None:
                unlinked += 1

            attachments.append(
                {
                    "attachment_id": aid,
                    "page_id": page_id,
                    "file_name": file_name,
                    "content_type": content_type,
                }
            )

    labels_by_page, label_diag = _parse_labels(root, pages_by_id)
    ancestors_by_page = _resolve_ancestors(parent_of, pages_by_id)

    logger.info(
        "Parsed entities.xml: pages=%d, bodyContents=%d, attachments=%d, "
        "labels=%d, with-parent=%d "
        "(skipped: %d page revisions, %d non-current pages, "
        "%d attachment revisions, %d non-current attachments)",
        len(pages_by_id),
        len(body_map),
        len(attachments),
        sum(len(v) for v in labels_by_page.values()),
        len(ancestors_by_page),
        n_historical,
        n_not_current,
        n_att_historical,
        n_att_not_current,
    )
    if label_diag.namespaces and not labels_by_page:
        logger.warning(
            "No label from this export is attached to a page (expected namespaces: %s). Found: %s.",
            ", ".join(_LABEL_NAMESPACES),
            label_diag.summary(),
        )
    if not pages_by_id and (n_historical or n_not_current):
        # Everything was filtered away — an export shape we do not understand
        # is far more likely than a space that genuinely holds no live page.
        logger.warning(
            "All %d Page objects were filtered out as revisions or non-current. "
            "Check whether this Confluence version fills 'originalVersion' and "
            "'contentStatus' differently before trusting the ingest.",
            n_historical + n_not_current,
        )
    if attachments and unlinked == len(attachments):
        # Property NAMES are schema, never document content — safe to log.
        logger.warning(
            "None of the %d attachments has a page link: the link property of "
            "this Confluence version is not recognized. Property names found on "
            "Attachment objects: %s — extend _PAGE_LINK_PROPS in xml_parser.py.",
            len(attachments),
            sorted(n for n in seen_prop_names if n),
        )
    return ParsedExport(
        pages_by_id=pages_by_id,
        body_map=body_map,
        page_body_ids=page_body_ids,
        attachments=attachments,
        labels_by_page=labels_by_page,
        ancestors_by_page=ancestors_by_page,
    )


# Namespaces that hold shared, content-bearing labels. 'my' is somebody's
# personal bookmark and has no business steering a shared index; plugin
# namespaces (retrospectives-blueprint and friends) describe the template a
# page was made from, not what it is about.
_LABEL_NAMESPACES = ("global", "team")

# A parent chain deeper than this is a broken export, not a deep space. Without
# the cap a cycle would hang the ingest.
_MAX_ANCESTOR_DEPTH = 20


@dataclass
class _LabelDiagnostics:
    """Why labels did or did not land — schema only, never content.

    An export that yields zero labels has several possible causes and they
    need different fixes: everything sat in a personal namespace, the
    labellings hung off the space description, or they pointed at pages the
    revision filter dropped. Guessing costs a full re-ingest per attempt, so
    the parser counts all three and says which one it was.
    """

    namespaces: dict[str, int] = None  # type: ignore[assignment]
    n_labels: int = 0
    on_non_page: int = 0
    on_unknown_page: int = 0

    def __post_init__(self) -> None:
        if self.namespaces is None:
            self.namespaces = {}

    def summary(self) -> str:
        spread = ", ".join(f"{ns or '(empty)'}={n}" for ns, n in sorted(self.namespaces.items()))
        return (
            f"namespaces: {spread or 'none'}; "
            f"{self.on_non_page} labelling(s) on non-page content; "
            f"{self.on_unknown_page} on a page that is not in the index"
        )


def _parse_labels(
    root, pages_by_id: dict[str, str]
) -> tuple[dict[str, list[str]], _LabelDiagnostics]:
    """Collect the labels of every live page.

    Confluence keeps the label and the link apart: a ``Label`` object holds the
    name and the namespace, a ``Labelling`` object ties one label to one piece
    of content. Only labellings that point at a page we kept are of use — the
    export also labels the space description itself.
    """
    diag = _LabelDiagnostics()
    names: dict[str, str] = {}
    for obj in root.findall(".//{*}object"):
        if not obj.attrib.get("class", "").endswith("Label"):
            continue
        lid = obj.findtext("{*}id")
        props = {p.attrib.get("name"): (p.text or "") for p in obj.findall("{*}property")}
        namespace = (props.get("namespace") or "").strip().lower()
        name = (props.get("name") or "").strip()
        diag.namespaces[namespace] = diag.namespaces.get(namespace, 0) + 1
        if lid and name and namespace in _LABEL_NAMESPACES:
            names[lid] = name
    diag.n_labels = len(names)

    out: dict[str, list[str]] = {}
    for obj in root.findall(".//{*}object"):
        if not obj.attrib.get("class", "").endswith("Labelling"):
            continue
        label_id = content_id = None
        saw_content = False
        for prop in obj.findall("{*}property"):
            pname = prop.attrib.get("name")
            if pname == "label":
                label_id = prop.findtext(".//{*}id")
            elif pname == "content":
                saw_content = True
                # class="Page" — a labelling on the SpaceDescription is not a
                # page label and must not leak into a page's context.
                if (prop.attrib.get("class") or "").endswith("Page"):
                    content_id = prop.findtext(".//{*}id")
        name = names.get(label_id or "")
        if not name:
            continue
        if content_id is None:
            if saw_content:
                diag.on_non_page += 1
            continue
        if content_id not in pages_by_id:
            diag.on_unknown_page += 1
            continue
        bucket = out.setdefault(content_id, [])
        if name not in bucket:
            bucket.append(name)
    return out, diag


def _resolve_ancestors(
    parent_of: dict[str, str], pages_by_id: dict[str, str]
) -> dict[str, list[str]]:
    """Turn parent edges into a root-to-parent title chain per page.

    A chain stops at the first parent that is not a live page: the export can
    point at a draft or at a page from another space, and half a breadcrumb
    beats a wrong one. Cycles and absurd depths are cut off — a corrupt export
    must not hang the ingest.
    """
    out: dict[str, list[str]] = {}
    for page_id in pages_by_id:
        chain: list[str] = []
        seen = {page_id}
        current = parent_of.get(page_id)
        while current and current in pages_by_id and current not in seen:
            seen.add(current)
            chain.append(pages_by_id[current])
            if len(chain) >= _MAX_ANCESTOR_DEPTH:
                logger.warning(
                    "Ancestor chain of page %s is deeper than %d levels — "
                    "truncated; check the export for a loop.",
                    page_id,
                    _MAX_ANCESTOR_DEPTH,
                )
                break
            current = parent_of.get(current)
        if chain:
            out[page_id] = list(reversed(chain))  # root first
    return out


def find_entities_xml(unzip_dir: str | Path) -> str | None:
    """Locate entities.xml in an unzipped Confluence export."""
    for root_dir, _, files in os.walk(str(unzip_dir)):
        if "entities.xml" in files:
            return os.path.join(root_dir, "entities.xml")
    return None


def iter_html_pages(unzip_dir: str | Path) -> Iterator[dict]:
    """Yield page dicts from HTML files (HTML-export fallback).

    Each dict has: {id, title, text, source_path}
    """
    for root_dir, _, files in os.walk(str(unzip_dir)):
        for fn in files:
            low = fn.lower()
            if not (low.endswith(".html") or low.endswith(".htm")):
                continue
            path = os.path.join(root_dir, fn)
            text = _extract_html_file_text(path)
            if not text.strip():
                continue
            title = os.path.splitext(fn)[0]
            yield {
                "id": path,
                "title": title,
                "text": text,
                "source_path": path,
            }


def _extract_html_file_text(path: str) -> str:
    """Extract plain text from an HTML file."""
    from bs4 import BeautifulSoup

    try:
        with open(path, "rb") as f:
            data = f.read()
        soup = BeautifulSoup(data, "lxml")
        for tag in soup(["script", "style", "noscript", "header", "footer", "nav"]):
            tag.decompose()
        main = soup.find("main") or soup.find(id="main") or soup.find("article") or soup.body
        raw = main.get_text("\n", strip=True) if main else soup.get_text("\n", strip=True)
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
        return "\n".join(lines)
    except Exception as exc:
        logger.warning("HTML extract failed | %s | %s", path, exc)
        return ""
