"""FastAPI server for the Jira agent (binds to loopback; see ``server.host``).

Endpoints:
    POST /ask              submit a question, get an answer with cited Jira sources
    POST /search           semantic search only, no LLM synthesis
    GET  /media/{media_id} raw bytes of a harvested attachment image
    GET  /healthz          liveness and shard inventory
    GET  /                 minimal HTML page

The synthesizer is loaded lazily on the first /ask. /search hits FAISS only and skips the
LLM entirely. Both run their blocking work (embedding, FAISS, SQLite) in a worker thread, so
one slow request never stalls the event loop for the others.

The page text comes from the message catalog of ``settings.language``. Every value the
server interpolates into the HTML is escaped, and the page script inserts search results
and answers as text nodes only (never as HTML), with links restricted to http(s).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from html import escape
from pathlib import Path
from string import Template
from typing import Any

from fastapi import FastAPI
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from pydantic import BaseModel

from polder_agent_jira.config import Settings, message_catalog, resolve_media_root
from polder_sdk.locale import Catalog
from polder_sdk.mediastore import (
    VARIANT_MIME,
    MediaStore,
    mime_for_extension,
    parse_variant_width,
)

logger = logging.getLogger("jira.server")

# Media ids are sha256 hex digests; anything else is rejected before it can
# reach the filesystem.
_MEDIA_ID_RE = re.compile(r"^[a-f0-9]{64}$")
_MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable"

# Catalog keys (under server.ui.) the page script needs at runtime. They are
# shipped as JSON data, not spliced into the script source.
_SCRIPT_TEXT_KEYS = (
    "busy",
    "no_answer",
    "sources_heading",
    "results_heading",
    "score_label",
)


class AskRequest(BaseModel):
    question: str
    top_k: int | None = None
    project_keys: list[str] | None = None


class SearchRequest(BaseModel):
    query: str
    top_k: int | None = None
    project_keys: list[str] | None = None


_PAGE = Template("""<!doctype html>
<html lang="$html_lang">
<head>
<meta charset="utf-8">
<title>$title</title>
<style>
 body{font-family:system-ui,sans-serif;max-width:880px;margin:2rem auto;padding:0 1rem;color:#222}
 h1{font-size:1.4rem}
 textarea{width:100%;height:5rem;font-size:1rem;padding:.5rem}
 button{padding:.5rem 1rem;font-size:1rem;cursor:pointer}
 .src{background:#f4f4f4;padding:.5rem;margin:.4rem 0;border-left:3px solid #4a6}
 .src a{text-decoration:none;color:#06c;font-weight:bold}
 .ans{white-space:pre-wrap;background:#fafafa;padding:1rem;border:1px solid #ddd;border-radius:4px}
 .small{color:#666;font-size:.85rem}
 .snippet{margin-top:.4rem}
</style>
</head><body>
<h1>$title</h1>
<p class="small">$intro</p>
<textarea id="q" placeholder="$placeholder"></textarea>
<p><button id="ask" type="button">$ask_button</button>
<button id="search" type="button">$search_button</button></p>
<div id="out"></div>
<script id="ui-text" type="application/json">$script_text</script>
<script>
// Results are rendered with DOM APIs and textContent only: an answer, a
// summary, or a chunk can never become markup, and links leave the page only
// for http(s) URLs.
const T = JSON.parse(document.getElementById('ui-text').textContent);
const out = document.getElementById('out');
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
function safeHref(value) {
  try {
    const url = new URL(String(value || ''), window.location.href);
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : '';
  } catch (e) {
    return '';
  }
}
function link(url, text) {
  const href = safeHref(url);
  if (!href) return el('span', '', text);
  const a = el('a', '', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function score(value) { return Number(value || 0).toFixed(3); }
function show(nodes) { out.replaceChildren(...nodes); }
async function post(path, payload) {
  const r = await fetch(path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload),
  });
  return r.json();
}
function question() { return document.getElementById('q').value.trim(); }
async function ask() {
  const q = question(); if (!q) return;
  show([el('p', '', T.busy)]);
  render(await post('/ask', {question: q}));
}
async function search() {
  const q = question(); if (!q) return;
  show([el('p', '', T.busy)]);
  renderSearch(await post('/search', {query: q}));
}
function render(j) {
  const nodes = [el('div', 'ans', j.answer || T.no_answer), el('h3', '', T.sources_heading)];
  for (const s of (j.sources || [])) {
    const row = el('div', 'src');
    row.append('[' + s.n + '] ', link(s.url, s.issue_key), ' — ' + (s.summary || '') + ' ');
    row.append(el('span', 'small', '(' + (s.status || '') + ', '
      + String(s.updated || '').slice(0, 10) + ', ' + T.score_label + ' ' + score(s.score) + ')'));
    nodes.push(row);
  }
  show(nodes);
}
function renderSearch(j) {
  const nodes = [el('h3', '', T.results_heading)];
  for (const h of (j.hits || [])) {
    const row = el('div', 'src');
    row.append(link(j.deeplink_base + '/' + (h.issue_key || ''), h.issue_key),
      ' — ' + (h.summary || '') + ' ');
    row.append(el('span', 'small', '(' + (h.status || '') + ', '
      + T.score_label + ' ' + score(h.score) + ')'));
    row.append(el('div', 'small snippet', String(h.chunk || '').slice(0, 400) + '…'));
    nodes.push(row);
  }
  show(nodes);
}
document.getElementById('ask').addEventListener('click', ask);
document.getElementById('search').addEventListener('click', search);
</script>
</body></html>
""")


def _script_json(value: Any) -> str:
    """JSON for a ``<script type="application/json">`` block that cannot close the tag."""
    return (
        json.dumps(value, ensure_ascii=False)
        .replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
    )


def render_page(settings: Settings, messages: Catalog) -> str:
    """The HTML page at GET /, with every interpolated value escaped."""

    def text(key: str) -> str:
        return escape(messages.get(f"server.ui.{key}"))

    return _PAGE.substitute(
        html_lang=text("html_lang"),
        title=escape(settings.pipeline.name),
        intro=text("intro"),
        placeholder=text("placeholder"),
        ask_button=text("ask_button"),
        search_button=text("search_button"),
        script_text=_script_json(
            {key: messages.get(f"server.ui.{key}") for key in _SCRIPT_TEXT_KEYS}
        ),
    )


def create_app(settings: Settings, project_root: Path | None = None) -> FastAPI:
    """Build the FastAPI app.

    Args:
        settings: the loaded configuration.
        project_root: base directory for relative paths in settings built in code
            (:func:`~polder_agent_jira.config.load_config` already anchors them).
    """
    messages = message_catalog(settings.language)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Log the research backend 'auto' resolves to, so an operator sees at
        # startup whether answers come from the shared inference server or a
        # local model. Resolution itself stays lazy: this is informational only.
        from polder_agent_jira.rag.synthesize import resolved_backend_name

        try:
            research = settings.research
            resolved = resolved_backend_name(research)
            extra = f" (url={research.qa_inference_url})" if resolved == "inference_server" else ""
            logger.info("Research backend (lazy): %s%s", resolved, extra)
        except Exception as exc:  # informational only
            logger.warning("Could not resolve research backend at startup: %s", exc)
        yield

    app = FastAPI(title=settings.pipeline.name, lifespan=lifespan)

    @app.get("/", response_class=HTMLResponse)
    async def index() -> HTMLResponse:
        return HTMLResponse(render_page(settings, messages))

    @app.get("/healthz")
    async def healthz() -> dict[str, Any]:
        from polder_agent_jira.rag.search import discover_shards

        shards = discover_shards(settings.embeddings)
        return {
            "status": "ok",
            "shards": shards,
            "deeplink_base": settings.deeplink.base_url,
        }

    @app.get("/media/{media_id}")
    async def get_media(media_id: str, w: str | None = None) -> Response:
        """Serve harvested image bytes.

        Content-addressed, so the id fully determines the bytes: the response is immutable
        and safe to cache forever. Unknown or malformed ids give 404, never a filesystem
        error.

        ``?w=`` asks for a downscaled thumbnail. Every reason not to downscale (an unlisted
        width, a vector or animated format, a source already smaller) falls back to the
        original rather than failing, so a stray query parameter can never break an <img>.
        The ETag carries the width: the thumbnail is different bytes under the same id.
        """
        if not _MEDIA_ID_RE.match(media_id):
            return JSONResponse({"detail": "invalid media id"}, status_code=404)

        store = MediaStore(resolve_media_root(settings.media, project_root))
        path = store.find(media_id)
        if path is None:
            return JSONResponse({"detail": "media not found"}, status_code=404)

        mime = mime_for_extension(path.suffix) or "application/octet-stream"
        etag = media_id
        width = parse_variant_width(w)
        if width is not None:
            variant = store.ensure_variant(media_id, width, max_pixels=settings.media.max_pixels)
            if variant is not None:
                path, mime, etag = variant, VARIANT_MIME, f"{media_id}-w{width}"

        response = FileResponse(path, media_type=mime)
        response.headers["etag"] = etag
        response.headers["cache-control"] = _MEDIA_CACHE_CONTROL
        response.headers["x-content-type-options"] = "nosniff"
        return response

    def _search_payload(req: SearchRequest) -> dict[str, Any]:
        """Blocking part of /search: query embedding, FAISS, and the SQLite ref counts."""
        from polder_agent_jira.rag import search as search_mod
        from polder_agent_jira.rag.media_filter import filter_boilerplate_images
        from polder_agent_jira.rag.synthesize import enrich_images_with_source_url

        k = req.top_k or settings.research.top_k
        hits = search_mod.search(
            query=req.query,
            settings=settings,
            k=k,
            project_keys=req.project_keys,
        )
        # `images` is part of the agent API contract; shards built before image
        # harvesting simply carry an empty list.
        for hit in hits:
            hit.setdefault("images", [])
        # House-style images (logo, letterhead) never leave the server.
        # Query-time filtering keeps the threshold tunable without a re-ingest:
        # the bytes and the media rows stay in place.
        filter_boilerplate_images(hits, settings, project_root)
        # Attachment deep links (source_url) are built at query time from
        # deeplink.attachment_base_url; images without an attachment_id (older
        # shards) pass through without the key.
        for hit in hits:
            hit["images"] = enrich_images_with_source_url(
                hit.get("images") or [],
                settings.deeplink.attachment_base_url,
            )
        return {
            "hits": hits,
            "deeplink_base": settings.deeplink.base_url.rstrip("/"),
        }

    @app.post("/search")
    async def post_search(req: SearchRequest) -> JSONResponse:
        # Embedding the query and scanning FAISS shards block for as long as
        # they take; run them off the event loop.
        return JSONResponse(await asyncio.to_thread(_search_payload, req))

    @app.post("/ask")
    async def post_ask(req: AskRequest) -> JSONResponse:
        from polder_agent_jira.rag import search as search_mod
        from polder_agent_jira.rag.synthesize import synthesize

        k = req.top_k or settings.research.top_k
        hits = await asyncio.to_thread(
            search_mod.search,
            req.question,
            settings,
            k,
            req.project_keys,
        )
        result = await asyncio.to_thread(
            synthesize,
            req.question,
            hits,
            settings,
            project_root,
        )
        return JSONResponse(result)

    return app
