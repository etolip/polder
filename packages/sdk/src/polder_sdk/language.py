"""Lightweight language detection for source fragments.

Dense embeddings are largely language-agnostic, and that cuts both ways: a
document in another language on a related topic can outscore the page that
actually answers the question. For example, a German manual about
cryptographically signing email can outrank the page that explains how to add
an email signature. A score threshold cannot separate the two, because the
wrong document scores *higher*. What does separate them is the language: a
reader who asked in one language gains little from a manual in another, however
close the embedding is.

Deliberately dependency-free: ``langdetect`` and similar libraries ship a model,
which conflicts with the offline-first design. To tell nl/en/de/fr apart over a
few hundred characters, counting stopwords is plenty: those are exactly the
words that occur in every sentence and differ per language.
"""

from __future__ import annotations

import re
from collections import Counter

# Language code for "no verdict". Every consumer must treat it as "no reason to
# penalize": unknown is not the same as wrong.
UNKNOWN = ""

# Document languages that ``language_matches`` accepts by default even when they
# differ from the query language: English technical documentation is commonly
# useful next to a corpus in another language.
DEFAULT_TOLERATED_LANGUAGES: tuple[str, ...] = ("en",)


def _words(text: str) -> frozenset[str]:
    """Build a stopword set from a whitespace-separated block of words."""
    return frozenset(text.split())


# Function words that appear in almost every sentence of their language and
# rarely in the other three. Kept small on purpose: the longer the list, the
# more words shared between languages ('in', 'de', 'is') pollute the verdict.
_STOPWORDS: dict[str, frozenset[str]] = {
    "nl": _words("""
        het een van naar zijn niet dat aan voor met deze wordt worden kunnen
        je jij uw onze ook maar dan bij uit over tussen zoals waarbij hierbij
        moet moeten kan mag geen alle andere zelf nog altijd wanneer omdat
        wij zij hun hebben heeft werd volgens tenzij echter
    """),
    "en": _words("""
        the and you your this that with from have has been will would should
        their there these those which when where because about into through
        while after before between only also than them they were what
    """),
    "de": _words("""
        der die das und ist nicht ein eine einen einem eines dem den auch
        werden wird wurde sich auf mit von für durch oder aber wenn weil
        sind haben hat kann muss noch schon nach bei zum zur diese dieser
        sie ihr ihre man sowie damit
    """),
    "fr": _words("""
        le la les des une dans pour avec sur par que qui est sont vous nous
        ils elles ce cette cet mais donc alors plus tout tous comme ainsi
        avoir etre fait peut doit lorsque parce
    """),
}

_TOKEN_RE = re.compile(r"[^\W\d_]+", re.UNICODE)

# Below this number of recognized stopwords the verdict is unreliable; a table
# fragment or a list of file names contains hardly any function words.
_MIN_HITS = 4
# The winner must win clearly. Closely related languages such as Dutch and
# German share words, so a neck-and-neck race is not worth a verdict.
_MIN_MARGIN = 1.5


def detect_language(text: str, *, sample_chars: int = 1200) -> str:
    """Guess the language of a text fragment: ``nl``, ``en``, ``de``, ``fr``, or ``""``.

    Returns ``UNKNOWN`` whenever the verdict is not convincing: too few function
    words, or two languages too close together. That is deliberate: a wrong
    language penalty hides a good source, which is worse than letting an
    off-language document slip through now and then.

    Args:
        text: The fragment.
        sample_chars: Only the first ``sample_chars`` characters count; a longer
            sample does not make the verdict better, only slower.
    """
    if not text:
        return UNKNOWN
    tokens = _TOKEN_RE.findall(text[:sample_chars].casefold())
    if not tokens:
        return UNKNOWN

    counts: Counter[str] = Counter()
    for token in tokens:
        for lang, words in _STOPWORDS.items():
            if token in words:
                counts[lang] += 1

    if not counts:
        return UNKNOWN
    ranked = counts.most_common()
    best_lang, best = ranked[0]
    if best < _MIN_HITS:
        return UNKNOWN
    runner_up = ranked[1][1] if len(ranked) > 1 else 0
    if runner_up and best < runner_up * _MIN_MARGIN:
        return UNKNOWN
    return best_lang


def language_matches(
    query_lang: str, doc_lang: str, tolerated: tuple[str, ...] = DEFAULT_TOLERATED_LANGUAGES
) -> bool:
    """Whether a source in ``doc_lang`` fits a query in ``query_lang``.

    Unknown on either side always counts as a match; see :func:`detect_language`.

    Args:
        query_lang: Language of the query, as returned by :func:`detect_language`.
        doc_lang: Language of the source fragment.
        tolerated: Document languages accepted even when they differ from the
            query language. Defaults to ``DEFAULT_TOLERATED_LANGUAGES``
            (English); pass ``()`` to require an exact match.
    """
    if not query_lang or not doc_lang or query_lang == doc_lang:
        return True
    return doc_lang in tolerated
