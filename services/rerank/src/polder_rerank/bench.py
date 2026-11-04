"""Operator benchmark: measure rerank latency against a latency budget.

Sends synthetic passages (about 512 tokens each) to a *running* rerank service and reports the
latency per call. Run it after a model or thread-count change to check the budget before you
trust the gateway timeout settings.

    uv run python -m polder_rerank.bench                      # 30 passages, 5 rounds
    uv run python -m polder_rerank.bench --passages 14 --rounds 3
    uv run python -m polder_rerank.bench --endpoint http://127.0.0.1:8004

The default endpoint comes from the rerank settings. Only the standard library is used for the
HTTP calls.
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.error
import urllib.request
from typing import Any

from polder_rerank.config import get_settings

# Filler text, repeated until a passage reaches the requested length so the cross-encoder pays
# the full sequence-length cost.
_SENTENCE = (
    "The controller shall implement appropriate technical and organizational measures to "
    "ensure a level of security appropriate to the risk, taking into account the state of "
    "the art and the costs of implementation. "
)
_QUERY = "Which security measures are mandatory when processing personal data?"


def build_payload(passages: int, chars_per_passage: int) -> dict[str, Any]:
    """Build a rerank request with ``passages`` identical passages of the given length."""
    reps = max(1, chars_per_passage // len(_SENTENCE) + 1)
    text = (_SENTENCE * reps)[:chars_per_passage]
    return {
        "query": _QUERY,
        "topK": 5,
        "documents": [{"id": f"doc-{i}", "text": text} for i in range(passages)],
    }


def call_rerank(endpoint: str, payload: dict[str, Any], timeout_s: float) -> float:
    """POST ``/rerank`` once and return the wall-clock seconds. Raises on HTTP errors."""
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{endpoint.rstrip('/')}/rerank",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    started = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        resp.read()
    return time.perf_counter() - started


def _default_endpoint() -> str:
    settings = get_settings()
    host = f"[{settings.host}]" if ":" in settings.host else settings.host
    return f"http://{host}:{settings.port}"


def main(argv: list[str] | None = None) -> int:
    """Run the benchmark; the exit code is 0 within budget, 1 above it, 2 if unreachable."""
    parser = argparse.ArgumentParser(description="Measure rerank service latency.")
    parser.add_argument("--endpoint", default=None, help="Service URL (default: from settings)")
    parser.add_argument("--passages", type=int, default=30)
    parser.add_argument("--chars", type=int, default=2000, help="characters per passage")
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--budget", type=float, default=3.0, help="latency budget in seconds")
    parser.add_argument("--timeout", type=float, default=300.0)
    args = parser.parse_args(argv)

    endpoint = args.endpoint or _default_endpoint()
    payload = build_payload(args.passages, args.chars)
    print(
        f"[bench] {args.rounds} rounds x {args.passages} passages "
        f"x ~{args.chars} chars -> {endpoint}/rerank"
    )

    timings: list[float] = []
    try:
        warmup = call_rerank(endpoint, payload, args.timeout)
        print(f"[bench] warm-up (cold cache and model): {warmup:.2f}s, not counted")
        for i in range(args.rounds):
            elapsed = call_rerank(endpoint, payload, args.timeout)
            timings.append(elapsed)
            print(f"[bench] round {i + 1}: {elapsed:.2f}s")
    except urllib.error.URLError as exc:
        print(f"[bench] ERROR: service not reachable at {endpoint}: {exc}", file=sys.stderr)
        return 2

    p50 = statistics.median(timings)
    worst = max(timings)
    print(f"[bench] p50={p50:.2f}s  max={worst:.2f}s  budget={args.budget:.1f}s")
    if worst <= args.budget:
        print("[bench] PASS: within budget.")
        return 0
    print(
        "[bench] FAIL: above budget. Options: raise rerank.torchNumThreads, lower "
        "rerank.maxLength (512 -> 256), or consider an int8 ONNX export.",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
