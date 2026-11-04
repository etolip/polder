"""Shared document context for retrieval agents.

Every source has fields that are *about* a document rather than *in* it, and
those fields are easily lost at ingest. A typical case: a page about
configuring an email signature never mentions the mail product in its body,
but carries the product name as a label and sits under the product's page. A
question that names the product does not find it on the text alone.

Every source fills the same three fields. Example mappings:

============  ===================================================
source        labels / ancestors / kinds
============  ===================================================
Confluence    page labels / page hierarchy / —
Jira          issue labels / project + component / issue type
filesystem    — / folder segments of the path / file extension
legal texts   category / source / publication type
============  ===================================================

The context travels in the chunk metadata (sidecar format 3, see
``polder_sdk.metadata``) and is weighted at query time by
``polder_sdk.retrieval_boost``. It deliberately does *not* go into the
extracted document text (``full_text``): that would force a full
re-extraction of the corpus, while the gain is in the ranking, not in the text.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

# Key under which the context is stored in a chunk record.
CONTEXT_FIELD = "context"


def _clean(values: Iterable[str] | None) -> tuple[str, ...]:
    """Strip, drop empty values, and deduplicate case-insensitively, keeping order.

    The order is meaningful: for ``ancestors`` it runs from the root to the
    parent, which is exactly how a breadcrumb reads. The first spelling of a
    duplicate wins.
    """
    if not values:
        return ()
    out: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = str(value or "").strip()
        if not text:
            continue
        key = text.casefold()
        if key in seen:
            continue
        seen.add(key)
        out.append(text)
    return tuple(out)


@dataclass(frozen=True)
class DocumentContext:
    """What a document *is*, independent of what it contains.

    Attributes:
        labels: Freely assigned keywords. The strongest signal, because a person
            chose them deliberately.
        ancestors: The hierarchy above the document, from the root to the direct
            parent. Weaker than labels; see :meth:`header_line` and
            ``polder_sdk.retrieval_boost``.
        kinds: Kind or type, such as an issue type or a file extension.
    """

    labels: tuple[str, ...] = ()
    ancestors: tuple[str, ...] = ()
    kinds: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        object.__setattr__(self, "labels", _clean(self.labels))
        object.__setattr__(self, "ancestors", _clean(self.ancestors))
        object.__setattr__(self, "kinds", _clean(self.kinds))

    def __bool__(self) -> bool:
        return bool(self.labels or self.ancestors or self.kinds)

    def as_metadata(self) -> dict[str, list[str]]:
        """Serialize for the shard sidecar; empty fields are omitted.

        An empty context yields an empty dict, so the caller can omit the key
        altogether and shards of documents without context do not grow by a
        single byte.
        """
        out: dict[str, list[str]] = {}
        if self.labels:
            out["labels"] = list(self.labels)
        if self.ancestors:
            out["ancestors"] = list(self.ancestors)
        if self.kinds:
            out["kinds"] = list(self.kinds)
        return out

    @classmethod
    def from_metadata(cls, meta: dict[str, Any] | None) -> DocumentContext:
        """Read back what :meth:`as_metadata` wrote.

        Deliberately tolerant: a sidecar written before context existed lacks
        the key, and a partially filled or oddly typed block must never crash a
        search. A single string counts as a one-element list; anything else that
        is malformed yields an empty field.
        """
        if not isinstance(meta, dict):
            return cls()

        def _field(name: str) -> tuple[str, ...]:
            value = meta.get(name)
            if isinstance(value, str):
                return _clean([value])
            if isinstance(value, (list, tuple)):
                return _clean(value)
            return ()

        return cls(labels=_field("labels"), ancestors=_field("ancestors"), kinds=_field("kinds"))

    def header_line(self) -> str:
        """The line placed next to the title in the chunk header.

        Labels only. The breadcrumb is deliberately left out: in testing, adding
        the ancestors to the embedded text lowered the score of the target page.
        Ancestors belong in the metadata, where the ranking can weigh them
        without diluting the embedding.
        """
        if not self.labels:
            return ""
        return "Labels: " + ", ".join(self.labels)


def context_from_record(record: dict[str, Any] | None) -> DocumentContext:
    """Extract the context from a complete chunk record.

    Convenience for the search side, which receives records rather than bare
    context blocks.
    """
    if not isinstance(record, dict):
        return DocumentContext()
    return DocumentContext.from_metadata(record.get(CONTEXT_FIELD))
