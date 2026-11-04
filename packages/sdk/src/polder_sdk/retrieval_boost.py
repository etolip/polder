"""Context bonus on top of the dense vector score.

Dense retrieval averages one vector over a whole chunk. A rare product name that
only appears in a document's metadata barely moves that vector. A typical case:
a page about configuring an email signature never mentions the mail product in
its body, but carries the product name as a label and sits under the product's
parent page. A question that names the product then ranks that page far below
the top results.

The correction therefore belongs at the ranking level, not in the embedding: a
bounded bonus applied after the search, based on ``polder_sdk.document_context``.
That is tunable, measurable, and costs no embedding time.

The default weights encode one observation: an ancestor is a much weaker signal
than a label, because every page under the same parent shares it. Set the
ancestor bonus too high and a sibling page that only shares the ancestor is
lifted just as much as the labeled target, so nothing is gained.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from polder_sdk.document_context import DocumentContext, context_from_record

# Single-character words carry no meaning and match everywhere. The rest of the
# tokenization is deliberately simple, because labels are already short keywords.
_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)

# Field that keeps the original vector score after the bonus is applied, so a
# log line can show the difference.
BASE_SCORE_FIELD = "base_score"
BONUS_FIELD = "context_bonus"


@dataclass(frozen=True)
class BoostWeights:
    """How much each context signal counts.

    The defaults are conservative starting points, meant to be tuned per corpus
    and overridden from configuration (see :meth:`from_config`). ``cap`` is not
    a detail: it keeps a page with five accidentally matching labels from
    outranking a strong content match.
    """

    label: float = 0.08
    ancestor: float = 0.02
    kind: float = 0.02
    cap: float = 0.15

    @classmethod
    def from_config(cls, raw: dict[str, Any] | None) -> BoostWeights:
        """Read the weights from a config mapping; missing or invalid keys keep the default."""
        if not isinstance(raw, dict):
            return cls()
        base = cls()

        def _f(name: str, fallback: float) -> float:
            value = raw.get(name, fallback)
            try:
                return float(value)
            except (TypeError, ValueError):
                return fallback

        return cls(
            label=_f("label", base.label),
            ancestor=_f("ancestor", base.ancestor),
            kind=_f("kind", base.kind),
            cap=_f("cap", base.cap),
        )

    def is_off(self) -> bool:
        """Whether the bonus is effectively disabled, in which case all work is skipped."""
        return self.cap <= 0 or max(self.label, self.ancestor, self.kind) <= 0


# Shared default; safe as a default argument because the dataclass is frozen.
_DEFAULT_WEIGHTS = BoostWeights()


def tokenize(text: str) -> set[str]:
    """Split into casefolded words of at least two characters."""
    return {t for t in _TOKEN_RE.findall((text or "").casefold()) if len(t) > 1}


def _term_matches(term: str, query_tokens: set[str]) -> bool:
    """Whether this context term matches the query.

    Matches on whole words, never on substrings: ``v2`` must not match ``v20``.
    A compound label only counts when *all* of its words appear in the query, so
    ``kb-how-to-article`` does not ride along on one incidental word.
    """
    tokens = tokenize(term)
    return bool(tokens) and tokens <= query_tokens


def context_bonus(
    query: str, context: DocumentContext, weights: BoostWeights = _DEFAULT_WEIGHTS
) -> float:
    """Compute the bonus for one document, capped at ``weights.cap``."""
    if not context or weights.is_off():
        return 0.0
    query_tokens = tokenize(query)
    if not query_tokens:
        return 0.0

    total = 0.0
    for term in context.labels:
        if _term_matches(term, query_tokens):
            total += weights.label
    for term in context.ancestors:
        if _term_matches(term, query_tokens):
            total += weights.ancestor
    for term in context.kinds:
        if _term_matches(term, query_tokens):
            total += weights.kind
    return min(total, weights.cap) if total > 0 else 0.0


def apply_context_boost(
    hits: Sequence[dict[str, Any]],
    query: str,
    weights: BoostWeights = _DEFAULT_WEIGHTS,
    score_field: str = "score",
) -> list[dict[str, Any]]:
    """Return the hits with the bonus applied, re-sorted by score.

    A boosted hit is returned as a shallow copy that also carries ``base_score``
    and ``context_bonus``, so a log line or the UI can show *why* it moved up.
    Hits without a bonus are passed through as the same, unmodified objects: no
    score changes unless a context term matches. When the weights are off, the
    hits are returned in their original order.

    Important: call this on a *wider* candidate set than the final top-k. If you
    truncate first, the page the bonus was meant to rescue is already gone.
    """
    if weights.is_off():
        return list(hits)

    out: list[dict[str, Any]] = []
    for hit in hits:
        bonus = context_bonus(query, context_from_record(hit), weights)
        if bonus <= 0:
            out.append(hit)
            continue
        base = float(hit.get(score_field, 0.0) or 0.0)
        boosted = dict(hit)
        boosted[BASE_SCORE_FIELD] = base
        boosted[BONUS_FIELD] = bonus
        boosted[score_field] = base + bonus
        out.append(boosted)

    out.sort(key=lambda h: float(h.get(score_field, 0.0) or 0.0), reverse=True)
    return out


def summarize(hits: Iterable[dict[str, Any]]) -> str:
    """One-line summary for the operator log.

    Without this line the weights cannot be tuned: you see a different order,
    but not whether the bonus had anything to do with it.
    """
    boosted = [h for h in hits if h.get(BONUS_FIELD)]
    if not boosted:
        return "no hit received a context bonus"
    top = max(boosted, key=lambda h: float(h.get(BONUS_FIELD) or 0.0))
    return (
        f"{len(boosted)} hit(s) with a context bonus, "
        f"largest +{float(top.get(BONUS_FIELD) or 0.0):.3f}"
    )
