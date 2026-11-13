"""The sample corpus in examples/corpus, scanned and parsed with the shipped example config.

No model, no database and no network: the scan and the parsers are plain Python. The test is the
dry listing a newcomer cannot run before the first index: it shows that the default quickstart
configuration finds every document and that each one yields text, with the facts that
examples/README.md promises as the expected answers.
"""

from __future__ import annotations

from collections import Counter
from pathlib import Path

import pytest

from polder_agent_filesystem.config import EXAMPLE_CONFIG_NAME, load_config
from polder_agent_filesystem.fetcher.filesystem_fetcher import scan_all_roots
from polder_agent_filesystem.processor.parser_registry import extract_text

_REPO_ROOT = Path(__file__).resolve().parents[3]
_CORPUS = _REPO_ROOT / "examples" / "corpus"
_EXAMPLE = _REPO_ROOT / "agents" / "filesystem" / EXAMPLE_CONFIG_NAME

#: file name -> a fact that a demo question in examples/README.md depends on.
_FACTS = {
    "oncall-runbook.md": "10 minutes",
    "expense-policy.md": "EUR 25 per day",
    "verlofregeling.txt": "25 vakantiedagen",
    "product-faq.txt": "21 days",
    "security-incident-policy.html": "within 1 hour",
    "vergadernotulen-planning-q3.md": "14 oktober",
    "werkplek-faq.html": "2,15",
    "onboarding-guide.md": "10 working days",
}


@pytest.fixture
def settings(monkeypatch, tmp_path):
    monkeypatch.delenv("POLDER_FILESYSTEM_ROOT", raising=False)
    monkeypatch.chdir(tmp_path)
    return load_config(_EXAMPLE)


@pytest.fixture
def scan(settings):
    s = settings
    allowed = set(s.parsers.enabled_extensions())
    return scan_all_roots(s.sources, allowed, s.parsers.min_file_size_bytes)["corpus"]


def test_the_scan_finds_every_corpus_document_by_extension(scan):
    assert Counter(f.extension for f in scan) == {"md": 4, "txt": 2, "html": 2}
    assert sorted(Path(f.relpath).name for f in scan) == sorted(_FACTS)
    assert all(not f.skip_reason for f in scan)


def test_the_corpus_holds_nothing_the_scan_would_skip(settings):
    on_disk = [p for p in _CORPUS.rglob("*") if p.is_file()]
    assert len(on_disk) == len(_FACTS)


def test_every_document_parses_and_holds_its_demo_fact(scan, settings):
    for scanned in scan:
        name = Path(scanned.relpath).name
        text = extract_text(scanned.abspath, scanned.extension, settings.parsers)
        text = " ".join(text.split())  # the documents wrap lines inside a fact
        assert _FACTS[name] in text, f"{name} lost its fact {_FACTS[name]!r}"


def test_the_html_documents_lose_their_markup_but_keep_headings(scan, settings):
    html = next(f for f in scan if f.extension == "html" and "security" in f.relpath)
    text = extract_text(html.abspath, "html", settings.parsers)
    assert "<p>" not in text
    assert "[h1] Security incident policy" in text


def test_the_corpus_stays_fictional_and_offline_safe():
    text = "\n".join(p.read_text(encoding="utf-8") for p in _CORPUS.iterdir())
    for host in ("http://", "https://"):
        assert host not in text
    assert "@" not in text.replace("@example.com", "")
