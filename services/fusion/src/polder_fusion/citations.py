"""Parse, validate, and strip ``[id]`` citation markers in fused answers.

The model cites evidence with ``[snippet-id]`` markers that match ``Snippet.id``. A snippet id
starts with the id of the agent that minted it, followed by a hyphen, optional alphanumeric
segments, and a numeric tail::

    wiki-1            <agent>-<index>
    filesystem-2-19   <agent>-<index>-<chunk>
    issues-ABC-385-0  <agent>-<key segments>-<seq>

The agent id is any lowercase id (``[a-z][a-z0-9-]*``), so new agents need no change here.
Bracketed prose without a numeric tail (``[note]``, ``[TODO]``, ``[wiki-setup]``) is never a
citation. A citation-shaped marker whose id was not among the retrieved snippets is treated as
hallucinated: it is stripped from the answer and reported in ``invalidCitations``. That also
applies to prose that merely looks like an id (``[stage-1]``); stripping it is the safe side.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Iterator

from .schema import Citation

#: Lowercase agent id, as in :data:`polder_fusion.schema.AGENT_ID_PATTERN`.
_AGENT_ID = r"[a-z][a-z0-9-]*"
#: Snippet id: agent id, hyphen, optional ``<alnum>-`` segments, numeric tail.
CITATION_ID = rf"{_AGENT_ID}-(?:[A-Za-z0-9]+-)*[0-9]+"
#: Longer bracketed tokens are never citations. The bound keeps the shape check cheap: the
#: model's output is shaped by retrieved text, and an unbounded id would make it quadratic.
MAX_CITATION_ID_LENGTH = 200

_CITATION_ID_RE = re.compile(CITATION_ID)
# Candidate markers: one character class, so scanning stays linear in the answer length.
_MARKER_RE = re.compile(r"\[([a-z][A-Za-z0-9-]*)\]")


def is_citation_id(token: str) -> bool:
    """True when ``token`` (without brackets) has the shape of a snippet id."""
    return len(token) <= MAX_CITATION_ID_LENGTH and _CITATION_ID_RE.fullmatch(token) is not None


def _markers(answer: str) -> Iterator[re.Match[str]]:
    """Every ``[snippet-id]`` marker in ``answer``, in order."""
    for match in _MARKER_RE.finditer(answer):
        if is_citation_id(match.group(1)):
            yield match


def parse_citations(answer: str) -> list[Citation]:
    """Return a ``Citation`` per distinct snippet id, with the offset of every marker."""
    positions_by_id: dict[str, list[int]] = defaultdict(list)
    for match in _markers(answer):
        positions_by_id[match.group(1)].append(match.start())
    return [
        Citation(snippetId=snippet_id, positions=positions)
        for snippet_id, positions in positions_by_id.items()
    ]


def validate(
    citations: list[Citation],
    valid_snippet_ids: Iterable[str],
) -> tuple[list[Citation], list[str]]:
    """Split ``citations`` into (valid, invalid_ids): valid ids were actually retrieved."""
    valid_set = set(valid_snippet_ids)
    valid: list[Citation] = []
    invalid_ids: list[str] = []
    for citation in citations:
        if citation.snippetId in valid_set:
            valid.append(citation)
        else:
            invalid_ids.append(citation.snippetId)
    return valid, invalid_ids


def strip_invalid(answer: str, invalid_ids: Iterable[str]) -> str:
    """Remove ``[id]`` occurrences whose ids are in ``invalid_ids``."""
    invalid_set = set(invalid_ids)
    if not invalid_set:
        return answer

    def _sub(match: re.Match[str]) -> str:
        token = match.group(1)
        return "" if token in invalid_set and is_citation_id(token) else match.group(0)

    return _MARKER_RE.sub(_sub, answer)
