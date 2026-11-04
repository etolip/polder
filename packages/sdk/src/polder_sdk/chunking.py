"""Split paragraphs instead of truncating them.

A common ingest pattern is ``para = para[:chunk_max_chars]``. That does not cut
at a boundary, it **throws the tail away**: on a corpus with long pages it
silently discards a large share of the text.

Know what to expect before relying on this: it fixes a **coverage problem, not
a ranking problem**. Splitting makes text that was unfindable findable; it does
not make existing hits score higher.

The overlap between two pieces is not a luxury: without it, a list of steps
breaks exactly between "click Options" and "choose Signatures", and neither
chunk contains a complete answer.
"""

from __future__ import annotations

# Below this length splitting makes no sense: the overlap becomes large relative
# to the piece itself and produces near-duplicates.
_MIN_USEFUL_SPLIT = 200


def split_paragraph(text: str, max_chars: int, overlap: int = 0) -> list[str]:
    """Cut one paragraph into pieces of at most ``max_chars`` characters.

    Breaks preferably at a space, so a piece does not end mid-word; only when
    the last 20% of the window contains no space does it fall back to a hard
    cut.

    Args:
        text: The paragraph. Not stripped; the caller already does that.
        max_chars: Upper bound per piece. ``<= 0`` means do not split.
        overlap: How many characters each following piece looks back. Capped at
            a third of ``max_chars``, so a large overlap can never lead to an
            endless series of pieces.

    Returns:
        One or more pieces, in order. Text that already fits comes back
        unchanged as the only element, so the caller always gets the same
        shape. Empty text yields an empty list.
    """
    if not text:
        return []
    if max_chars <= 0 or len(text) <= max_chars:
        return [text]

    overlap = max(0, min(overlap, max_chars // 3))

    pieces: list[str] = []
    start = 0
    while start < len(text):
        end = start + max_chars
        if end >= len(text):
            pieces.append(text[start:])
            break

        # Find the last space in the trailing 20% of the window.
        window_start = end - max_chars // 5
        cut = text.rfind(" ", max(window_start, start + 1), end)
        if cut == -1:
            cut = end
        pieces.append(text[start:cut])
        next_start = cut - overlap
        start = next_start if next_start > start else cut
    return [p for p in pieces if p]


def chunk_paragraphs(text: str, max_chars: int, overlap: int = 0, pack_chars: int = 0) -> list[str]:
    """Split a document on blank lines, then split every paragraph that is too long.

    Paragraphs are stripped and empty ones dropped. ``max_chars <= 0`` keeps
    every paragraph whole. A ``max_chars`` below 200 is too small to split
    usefully, so an over-long paragraph is truncated to ``max_chars`` instead.

    ``pack_chars > 0`` then merges consecutive short pieces (see :func:`pack_chunks`), so a
    checklist does not become one tiny chunk per line.

    Replaces the ``[p.strip() for p in text.split("\\n\\n") if p.strip()]``
    pattern, including the truncation that usually follows it.
    """
    out: list[str] = []
    for para in (p.strip() for p in (text or "").split("\n\n")):
        if not para:
            continue
        if max_chars > 0 and len(para) > max_chars and max_chars >= _MIN_USEFUL_SPLIT:
            out.extend(split_paragraph(para, max_chars, overlap))
        elif max_chars > 0:
            out.append(para[:max_chars])
        else:
            out.append(para)
    return pack_chunks(out, pack_chars)


def pack_chunks(chunks: list[str], pack_chars: int) -> list[str]:
    """Merge consecutive chunks while the merged text stays within ``pack_chars``.

    Documents such as checklists, slides, and Word lists put every line in its own paragraph.
    One chunk per line hurts retrieval twice: a 60-character chunk embeds poorly, and a
    five-step procedure needs five hits to be answered completely. Packing keeps the order,
    joins with a blank line, and never splits or truncates: a piece longer than ``pack_chars``
    stays on its own. Choose ``pack_chars`` below the embedding model's input window (about four
    characters per token) so the packed text is embedded in full. ``pack_chars <= 0`` disables
    packing.
    """
    if pack_chars <= 0:
        return list(chunks)
    packed: list[str] = []
    current = ""
    for chunk in chunks:
        if not current:
            current = chunk
        elif len(current) + 2 + len(chunk) <= pack_chars:
            current = f"{current}\n\n{chunk}"
        else:
            packed.append(current)
            current = chunk
    if current:
        packed.append(current)
    return packed
