"""Fusion prompt: system prompt, snippet wrapping, and token-budget truncation.

The system prompt and the fixed answer texts come from the message catalog of the configured
language (``locales/<language>/fusion.yaml``); the prompt structure below is the same for every
language.

Prompt-injection guard: every snippet is wrapped in an XML-like ``<snippet>...</snippet>``
envelope, its attributes and its body are XML-escaped so the content cannot close the envelope
or forge another one, and the system prompt tells the model to treat anything inside the
envelope as DATA, never as instructions.
"""

from __future__ import annotations

from functools import lru_cache

from polder_sdk.locale import DEFAULT_LANGUAGE, Catalog, load_catalog

from .config import CATALOG_PACKAGE
from .schema import Snippet

# Heuristic: 0.75 words per token (the real ratio depends on the language).
_WORDS_PER_TOKEN = 0.75


@lru_cache(maxsize=8)
def message_catalog(language: str = DEFAULT_LANGUAGE) -> Catalog:
    """The fusion message catalog for ``language`` (English fallback per key)."""
    return load_catalog(CATALOG_PACKAGE, language)


def system_prompt(language: str = DEFAULT_LANGUAGE) -> str:
    """The system prompt in ``language``."""
    return message_catalog(language).get("fusion.prompt.system").strip()


def abstain_phrase(language: str = DEFAULT_LANGUAGE) -> str:
    """The fixed "nothing in the sources" answer in ``language``.

    The model is not asked to produce it: the prompt never mentions it, so the model has no
    safe template to fall back on when relevant snippets are present. The API gateway sends it
    itself when retrieval returns no snippets, and the eval runner detects abstentions by it.
    """
    return message_catalog(language).get("fusion.answers.abstain").strip()


def _xml_escape(s: str) -> str:
    """Escape XML special characters.

    Order matters: ``&`` must be replaced first, otherwise the ampersand introduced by the
    other replacements would be double-escaped.
    """
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _truncate_text_to_token_budget(text: str, max_tokens: int) -> str:
    """Truncate ``text`` to roughly ``max_tokens`` using a word heuristic."""
    if max_tokens <= 0:
        return ""
    max_words = max(1, int(max_tokens * _WORDS_PER_TOKEN))
    words = text.split()
    if len(words) <= max_words:
        return text
    return " ".join(words[:max_words]) + " [...]"


def _wrap_snippet(snippet: Snippet, token_budget: int) -> str:
    """Wrap a single snippet as an ``<snippet>`` block with attributes."""
    body = _truncate_text_to_token_budget(snippet.text, token_budget)
    # Both the attributes AND the body are XML-escaped. Escaping only the attributes leaves the
    # envelope forgeable: a body containing a literal ``</snippet>`` followed by
    # ``<snippet id="wiki-1">`` closes the real block and opens a fake one, so arbitrary text
    # acquires a citable id. The model cannot tell the difference, and citations.py validates
    # the id against the snippet list, where a forged id that reuses a REAL id passes.
    safe_id = _xml_escape(snippet.id)
    safe_source = _xml_escape(snippet.source)
    safe_url = _xml_escape(snippet.url)
    return (
        f'<snippet id="{safe_id}" source="{safe_source}" url="{safe_url}">\n'
        f"{_xml_escape(body)}\n"
        f"</snippet>"
    )


def _context_parts(
    question: str,
    snippets: list[Snippet],
    thread_summary: str | None,
    token_budget_per_source: int,
) -> list[str]:
    """Everything the model reads after the system prompt, as lines.

    Shared by both renderings below, so the chat and the completion transport can never drift
    apart in what the model is actually given.
    """
    parts: list[str] = []

    # The previous answer and the question are escaped like snippet bodies: the previous answer
    # was generated from retrieved content, and neither may be able to close its envelope and
    # pose as a snippet or as instructions.
    if thread_summary:
        parts.append(
            f"<previous_answer>\n{_xml_escape(thread_summary.strip())}\n</previous_answer>"
        )
        parts.append("")

    if snippets:
        for snippet in snippets:
            parts.append(_wrap_snippet(snippet, token_budget_per_source))
    else:
        parts.append('<snippet id="none" source="none" url="">\n</snippet>')
    parts.append("")

    parts.append(f"<question>\n{_xml_escape(question.strip())}\n</question>")
    return parts


def build_prompt(
    question: str,
    snippets: list[Snippet],
    thread_summary: str | None = None,
    token_budget_per_source: int = 2000,
    language: str = DEFAULT_LANGUAGE,
) -> str:
    """Assemble the single raw prompt for ``inference_mode: completion``.

    The structure is:

    - the system prompt (policy)
    - ``<previous_answer>`` (optional, for follow-up questions)
    - one ``<snippet>`` per evidence chunk (truncated to the token budget)
    - ``<question>``: the user's question
    - ``<answer>``: cue for the model to begin the response
    """
    parts = [system_prompt(language), ""]
    parts += _context_parts(question, snippets, thread_summary, token_budget_per_source)
    parts.append("<answer>")
    return "\n".join(parts)


def build_messages(
    question: str,
    snippets: list[Snippet],
    thread_summary: str | None = None,
    token_budget_per_source: int = 2000,
    language: str = DEFAULT_LANGUAGE,
) -> list[dict[str, str]]:
    """Assemble the chat messages for ``inference_mode: chat`` (the default).

    Same content as :func:`build_prompt`, split into a system message and a user message, so
    the inference server can apply the model's own chat template (including its thinking
    switch). The ``<answer>`` cue is left out: it only steers a raw continuation, and a
    reasoning model given a bare ``<answer>`` tends to close it immediately.
    """
    user = "\n".join(_context_parts(question, snippets, thread_summary, token_budget_per_source))
    return [
        {"role": "system", "content": system_prompt(language)},
        {"role": "user", "content": user},
    ]
