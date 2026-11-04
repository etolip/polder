"""Unit tests for the query-time context boost."""

from __future__ import annotations

from typing import Any

import pytest

from polder_sdk.document_context import CONTEXT_FIELD, DocumentContext
from polder_sdk.retrieval_boost import (
    BASE_SCORE_FIELD,
    BONUS_FIELD,
    BoostWeights,
    apply_context_boost,
    context_bonus,
    summarize,
    tokenize,
)

WEIGHTS = BoostWeights(label=0.08, ancestor=0.02, kind=0.02, cap=0.15)


def _hit(score: float, **context: list[str]) -> dict[str, Any]:
    hit: dict[str, Any] = {"score": score, "chunk": f"chunk {score}"}
    if context:
        hit[CONTEXT_FIELD] = context
    return hit


class TestBoostWeights:
    def test_defaults(self) -> None:
        assert BoostWeights() == WEIGHTS

    @pytest.mark.parametrize("raw", [None, [], "label: 1"])
    def test_from_config_without_mapping_gives_defaults(self, raw: Any) -> None:
        assert BoostWeights.from_config(raw) == BoostWeights()

    def test_from_config_overrides_and_falls_back_per_key(self) -> None:
        weights = BoostWeights.from_config({"label": "0.2", "ancestor": None, "cap": "high"})
        assert weights == BoostWeights(label=0.2, ancestor=0.02, kind=0.02, cap=0.15)

    @pytest.mark.parametrize(
        "weights",
        [BoostWeights(cap=0), BoostWeights(cap=-1), BoostWeights(label=0, ancestor=0, kind=0)],
    )
    def test_is_off(self, weights: BoostWeights) -> None:
        assert weights.is_off()

    def test_is_on_with_one_positive_weight(self) -> None:
        assert not BoostWeights(label=0, ancestor=0, kind=0.01).is_off()


class TestTokenize:
    def test_casefolds_and_drops_single_characters(self) -> None:
        assert tokenize("How do I add a Signature?") == {"how", "do", "add", "signature"}

    def test_splits_on_underscores_and_punctuation(self) -> None:
        assert tokenize("kb-how_to.article") == {"kb", "how", "to", "article"}

    def test_keeps_unicode_letters_and_digits(self) -> None:
        assert tokenize("Straße v2") == {"strasse", "v2"}

    def test_empty(self) -> None:
        assert tokenize("") == set()


class TestContextBonus:
    def test_label_ancestor_and_kind_weights_add_up(self) -> None:
        ctx = DocumentContext(labels=("mail",), ancestors=("client",), kinds=("guide",))
        assert context_bonus("mail client guide", ctx, WEIGHTS) == pytest.approx(0.12)

    def test_bonus_is_capped(self) -> None:
        ctx = DocumentContext(labels=("alpha", "beta", "gamma"))
        assert context_bonus("alpha beta gamma", ctx, WEIGHTS) == pytest.approx(0.15)

    def test_matches_whole_words_only(self) -> None:
        ctx = DocumentContext(labels=("v2",))
        assert context_bonus("upgrade to v20", ctx, WEIGHTS) == 0.0
        assert context_bonus("upgrade to v2", ctx, WEIGHTS) == pytest.approx(0.08)

    def test_compound_label_needs_all_words(self) -> None:
        ctx = DocumentContext(labels=("kb-how-to-article",))
        assert context_bonus("how to reset a password", ctx, WEIGHTS) == 0.0
        assert context_bonus("kb article on how to reset", ctx, WEIGHTS) == pytest.approx(0.08)

    def test_label_of_only_single_characters_never_matches(self) -> None:
        assert context_bonus("a mail", DocumentContext(labels=("a",)), WEIGHTS) == 0.0

    def test_no_bonus_without_context_tokens_or_weights(self) -> None:
        ctx = DocumentContext(labels=("mail",))
        assert context_bonus("mail", DocumentContext(), WEIGHTS) == 0.0
        assert context_bonus("?!", ctx, WEIGHTS) == 0.0
        assert context_bonus("mail", ctx, BoostWeights(cap=0)) == 0.0

    def test_uses_default_weights(self) -> None:
        assert context_bonus("mail", DocumentContext(labels=("mail",))) == pytest.approx(0.08)


class TestApplyContextBoost:
    def test_boosted_hit_moves_up_and_records_why(self) -> None:
        plain = _hit(0.60)
        labeled = _hit(0.55, labels=["signature"])
        out = apply_context_boost([plain, labeled], "add a signature", WEIGHTS)

        assert [h["chunk"] for h in out] == ["chunk 0.55", "chunk 0.6"]
        top = out[0]
        assert top["score"] == pytest.approx(0.63)
        assert top[BASE_SCORE_FIELD] == pytest.approx(0.55)
        assert top[BONUS_FIELD] == pytest.approx(0.08)

    def test_inputs_are_not_mutated_and_unboosted_hits_pass_through(self) -> None:
        plain = _hit(0.60)
        labeled = _hit(0.55, labels=["signature"])
        out = apply_context_boost([plain, labeled], "signature", WEIGHTS)

        assert out[1] is plain
        assert labeled == _hit(0.55, labels=["signature"])

    def test_sorts_by_score_even_without_any_bonus(self) -> None:
        hits = [_hit(0.1), _hit(0.3), _hit(0.2)]
        out = apply_context_boost(hits, "unrelated", WEIGHTS)
        assert [h["score"] for h in out] == [0.3, 0.2, 0.1]
        assert all(a is b for a, b in zip(out, [hits[1], hits[2], hits[0]], strict=True))

    def test_off_weights_keep_order_and_identity(self) -> None:
        hits = [_hit(0.1, labels=["x1"]), _hit(0.3)]
        out = apply_context_boost(hits, "x1", BoostWeights(cap=0))
        assert out == hits
        assert out is not hits

    def test_custom_score_field_and_missing_score(self) -> None:
        hits: list[dict[str, Any]] = [
            {"similarity": 0.5},
            {"similarity": None, CONTEXT_FIELD: {"labels": ["mail"]}},
        ]
        out = apply_context_boost(hits, "mail", WEIGHTS, score_field="similarity")
        assert out[0] is hits[0]
        assert out[1]["similarity"] == pytest.approx(0.08)
        assert out[1][BASE_SCORE_FIELD] == 0.0


def test_summarize() -> None:
    assert summarize([_hit(0.5)]) == "no hit received a context bonus"
    hits = [{BONUS_FIELD: 0.02}, {BONUS_FIELD: 0.1}, {"score": 1.0}]
    assert summarize(hits) == "2 hit(s) with a context bonus, largest +0.100"
