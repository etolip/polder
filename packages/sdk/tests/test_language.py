"""Unit tests for stopword-based language detection."""

from __future__ import annotations

import pytest

from polder_sdk.language import (
    DEFAULT_TOLERATED_LANGUAGES,
    UNKNOWN,
    detect_language,
    language_matches,
)

# Short synthetic fixtures, one per supported language.
SAMPLES = {
    "en": (
        "The settings that you need are in the menu, and they will be saved when you "
        "close the window. This is where you can also change your signature."
    ),
    "nl": (
        "Je moet de instellingen van uw handtekening aanpassen, zoals de tekst die je "
        "zelf hebt gekozen, en dan kan je ze opslaan met de knop."
    ),
    "de": (
        "Die Einstellungen sind nicht schwer zu finden, wenn man auf das Menü klickt und "
        "dann die Signatur auswählt, die man auch selbst ändern kann."
    ),
    "fr": (
        "Vous pouvez modifier la signature dans les paramètres, mais elle est enregistrée "
        "pour tous les messages que vous envoyez avec ce compte."
    ),
}


@pytest.mark.parametrize(("lang", "text"), sorted(SAMPLES.items()))
def test_detects_supported_languages(lang: str, text: str) -> None:
    assert detect_language(text) == lang


def test_detection_is_case_insensitive() -> None:
    assert detect_language(SAMPLES["en"].upper()) == "en"


@pytest.mark.parametrize("text", ["", "12345 67890 -- 42", "lorem ipsum dolor sit amet"])
def test_unknown_without_any_stopwords(text: str) -> None:
    assert detect_language(text) == UNKNOWN


def test_unknown_below_minimum_hits() -> None:
    assert detect_language("the cat and the dog") == UNKNOWN


def test_unknown_when_two_languages_are_close() -> None:
    assert detect_language("the and you your van dat aan met") == UNKNOWN
    assert detect_language("the and you your this der das und ist") == UNKNOWN


def test_clear_winner_despite_a_runner_up() -> None:
    assert detect_language("the and you your this that der") == "en"


def test_only_the_sample_prefix_counts() -> None:
    text = "x " * 1000 + SAMPLES["en"]
    assert detect_language(text) == UNKNOWN
    assert detect_language(text, sample_chars=len(text)) == "en"


class TestLanguageMatches:
    @pytest.mark.parametrize(("query", "doc"), [("", "de"), ("nl", ""), ("", "")])
    def test_unknown_on_either_side_matches(self, query: str, doc: str) -> None:
        assert language_matches(query, doc)

    def test_same_language_matches(self) -> None:
        assert language_matches("de", "de")

    def test_tolerated_document_language_matches(self) -> None:
        assert DEFAULT_TOLERATED_LANGUAGES == ("en",)
        assert language_matches("nl", "en")
        assert not language_matches("en", "nl")

    def test_other_languages_do_not_match(self) -> None:
        assert not language_matches("nl", "de")

    def test_custom_tolerated_languages(self) -> None:
        assert not language_matches("nl", "en", tolerated=())
        assert language_matches("en", "fr", tolerated=("fr",))
