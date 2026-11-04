#!/usr/bin/env python3
"""Operator tool: measure embedding throughput per thread count and batch size.

Runs the embedding model (by default the one the chosen agent is configured with) on synthetic
text and reports chunks per second, so the best setting per machine is measured instead of
guessed. Hyper-threading sometimes helps matrix work and sometimes hurts; only a measurement on
the target machine settles it.

The result becomes an environment variable, with no code change:

    export POLDER_CONFLUENCE_EMBED_THREADS=24      # or POLDER_JIRA_ / POLDER_FILESYSTEM_
    uv run polder-confluence-pipeline --rebuild-only

Agents are discovered under `agents/`. The model, the sequence length, and the default batch
size come from the agent's `embeddings` configuration (see the agent README for the load order).
The measurement runs in the current Python environment, so install the agent's local-model extra
first, for example:

    uv run --package polder-agent-confluence --extra local-models \\
        python tools/bench-embedding.py --agent confluence

Examples:

    # Default sweep (threads 8/16/24/32, limited to the logical cores):
    uv run python tools/bench-embedding.py --agent confluence

    # Quick (fewer repetitions), only two thread counts:
    uv run python tools/bench-embedding.py --agent confluence --threads 16,32 --quick

    # Compare batch sizes as well:
    uv run python tools/bench-embedding.py --agent confluence --batch-sizes 16,32,64

Note: do NOT run this at the same time as a pipeline; you would mostly measure how the two
processes fight over the same cores.

Privacy: the text is fully synthetic (generated in this script); no document, export, or
database is ever read.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from agent_discovery import default_root, discover_agents, load_agent_config

# Realistic chunk length: the agents cut at chunk_max_chars (about 2000) and embed with a
# sequence length of 384-512 tokens. This sentence is about 90 characters; 20 repetitions
# approximate a full chunk without using a real document.
SENTENCE = (
    "The operator opens the settings screen and selects the desired option for step {n} "
    "of the procedure. "
)
SENTENCES_PER_CHUNK = 20

DEFAULT_MODEL = "BAAI/bge-m3"
DEFAULT_MAX_SEQ_LENGTH = 512
DEFAULT_BATCH_SIZE = 32

# --- child process: one measurement with a fixed thread count ----------------------------------
#
# Thread settings must be in place before torch is imported, so every measurement runs in its
# own subprocess. This block is that subprocess.

_CHILD = r"""
import json, os, sys, time
threads = int(sys.argv[1]); batch_size = int(sys.argv[2])
n_chunks = int(sys.argv[3]); repeats = int(sys.argv[4]); model_name = sys.argv[5]
sentence = sys.argv[6]; per_chunk = int(sys.argv[7]); max_seq_length = int(sys.argv[8])
os.environ["OMP_NUM_THREADS"] = str(threads)
os.environ["MKL_NUM_THREADS"] = str(threads)
os.environ["TOKENIZERS_PARALLELISM"] = "false"
os.environ.setdefault("HF_HUB_OFFLINE", "1")

import torch
torch.set_num_threads(threads)
from sentence_transformers import SentenceTransformer

chunks = ["".join(sentence.format(n=i + j) for j in range(per_chunk))
          for i in range(n_chunks)]

model = SentenceTransformer(model_name, device="cpu", local_files_only=True)
model.max_seq_length = max_seq_length
model.encode(chunks[:batch_size], batch_size=batch_size,
             show_progress_bar=False)          # warm-up, not measured

best = None
for _ in range(repeats):
    t0 = time.perf_counter()
    model.encode(chunks, batch_size=batch_size, normalize_embeddings=True,
                 show_progress_bar=False)
    elapsed = time.perf_counter() - t0
    best = elapsed if best is None else min(best, elapsed)

print("BENCH_RESULT " + json.dumps({
    "threads": threads, "batch_size": batch_size,
    "seconds": round(best, 3),
    "chunks_per_sec": round(n_chunks / best, 2),
    "torch_threads": torch.get_num_threads(),
}))
"""


def _run_one(
    root: Path,
    threads: int,
    batch_size: int,
    n_chunks: int,
    repeats: int,
    model_name: str,
    max_seq_length: int,
) -> dict[str, Any] | None:
    """Run one measurement in a clean subprocess; None on failure."""
    cmd = [
        sys.executable,
        "-c",
        _CHILD,
        str(threads),
        str(batch_size),
        str(n_chunks),
        str(repeats),
        model_name,
        SENTENCE,
        str(SENTENCES_PER_CHUNK),
        str(max_seq_length),
    ]
    result = subprocess.run(cmd, cwd=root, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        last = (result.stderr or "").strip().splitlines()[-1:] or ["no output"]
        print(f"  ERROR (exit {result.returncode}): {last[0]}")
        return None
    for line in result.stdout.splitlines():
        if line.startswith("BENCH_RESULT "):
            parsed: dict[str, Any] = json.loads(line[len("BENCH_RESULT ") :])
            return parsed
    print("  ERROR: no measurement result in the output")
    return None


def _embedding_settings(root: Path, agent: str) -> dict[str, Any]:
    """The `embeddings` section of an agent's effective configuration (empty if absent)."""
    section = load_agent_config(root, agent).data.get("embeddings")
    return section if isinstance(section, dict) else {}


def main() -> int:
    cpu_total = os.cpu_count() or 8
    root = default_root()
    agents = discover_agents(root)
    parser = argparse.ArgumentParser(
        description="Measure embedding throughput per thread count and batch size."
    )
    parser.add_argument(
        "--agent",
        default="",
        choices=["", *agents],
        help=(
            "Which agent's embedding settings to use (default: the first discovered agent that "
            "has an embeddings section)."
        ),
    )
    parser.add_argument(
        "--threads",
        default="",
        help="Comma-separated thread counts. Empty = 8,16,24,32 limited to the logical cores.",
    )
    parser.add_argument(
        "--batch-sizes",
        default="",
        help="Comma-separated batch sizes (default: the agent's embeddings.batch_size).",
    )
    parser.add_argument(
        "--chunks",
        type=int,
        default=256,
        help="Number of synthetic chunks per measurement (default: 256).",
    )
    parser.add_argument(
        "--repeats",
        type=int,
        default=2,
        help="Repetitions per combination; the fastest counts (default: 2).",
    )
    parser.add_argument("--quick", action="store_true", help="Quick mode: 96 chunks, 1 repetition.")
    parser.add_argument(
        "--model",
        default="",
        help="Embedding model (default: the agent's embeddings.model).",
    )
    args = parser.parse_args()

    agent = args.agent
    if not agent:
        agent = next((a for a in agents if _embedding_settings(root, a)), "")
    settings = _embedding_settings(root, agent) if agent else {}
    model_name = args.model or str(settings.get("model") or DEFAULT_MODEL)
    max_seq_length = int(settings.get("max_seq_length") or DEFAULT_MAX_SEQ_LENGTH)
    default_batch = int(settings.get("batch_size") or DEFAULT_BATCH_SIZE)

    n_chunks = 96 if args.quick else args.chunks
    repeats = 1 if args.quick else args.repeats

    if args.threads:
        thread_counts = [int(t) for t in args.threads.split(",") if t.strip()]
    else:
        thread_counts = [t for t in (8, 16, 24, 32) if t <= cpu_total]
        if cpu_total not in thread_counts:
            thread_counts.append(cpu_total)
    batch_sizes = (
        [int(b) for b in args.batch_sizes.split(",") if b.strip()]
        if args.batch_sizes
        else [default_batch]
    )

    print(f"Embedding benchmark: agent {agent or '(none)'}, model {model_name}")
    print(
        f"  logical cores: {cpu_total} | chunks per measurement: {n_chunks} | "
        f"repetitions: {repeats} | max_seq_length: {max_seq_length}"
    )
    print("  (synthetic text; no document is read)")
    print()

    results: list[dict[str, Any]] = []
    for batch_size in batch_sizes:
        for threads in thread_counts:
            print(
                f"  measuring: threads={threads:<3} batch={batch_size:<3} ...", end=" ", flush=True
            )
            res = _run_one(root, threads, batch_size, n_chunks, repeats, model_name, max_seq_length)
            if res:
                warn = (
                    ""
                    if res["torch_threads"] == threads
                    else f"  NOTE: torch runs on {res['torch_threads']} threads"
                )
                print(f"{res['chunks_per_sec']:>8.2f} chunks/s ({res['seconds']}s){warn}")
                results.append(res)

    if not results:
        print("\nNo measurement succeeded. Is a pipeline running, or is the model not cached?")
        return 1

    print("\n  threads  batch   chunks/s   relative   torch")
    baseline = max(results, key=lambda r: r["chunks_per_sec"])
    for r in sorted(results, key=lambda r: -r["chunks_per_sec"]):
        share = r["chunks_per_sec"] / baseline["chunks_per_sec"]
        print(
            f"  {r['threads']:>7}  {r['batch_size']:>5}   {r['chunks_per_sec']:>8.2f}   "
            f"{share:>6.0%}   {r['torch_threads']:>5}"
        )

    # Identical throughput across different thread counts means threads are not the brake
    # here: the model is memory-bandwidth bound, or something else on the machine already
    # claims the cores.
    spread = max(r["chunks_per_sec"] for r in results) / max(
        1e-9, min(r["chunks_per_sec"] for r in results)
    )
    if len(results) > 1 and spread < 1.05:
        print(
            "\n  All measurements are within 5% of each other: threads are not the "
            "bottleneck here.\n  Probably memory bandwidth, or something else is running on the "
            "machine (a pipeline, agents)."
        )

    env_var = f"POLDER_{(agent or 'AGENT').upper().replace('-', '_')}_EMBED_THREADS"
    print(
        f"\nFastest combination: threads={baseline['threads']} "
        f"batch={baseline['batch_size']} ({baseline['chunks_per_sec']} chunks/s)."
    )
    print("Apply it without a code change:")
    print(f'  export {env_var}="{baseline["threads"]}"')
    if baseline["batch_size"] != default_batch:
        print(
            f"  and set embeddings.batch_size: {baseline['batch_size']} in the "
            f"{agent or 'agent'} configuration"
        )
    if baseline["threads"] <= cpu_total // 2:
        print(
            "Note: the gain is in the physical cores; using more threads than that brings "
            "nothing here."
        )
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nInterrupted.")
        sys.exit(130)
