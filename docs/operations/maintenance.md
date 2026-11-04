# Maintenance tools

The scripts in `tools/` keep an installation healthy after the first setup: they record the
effective configuration, validate embedding servers, make databases safe to copy, reclaim disk
space, measure retrieval quality, and re-run ingest pipelines. Run them from the project root
with `uv run python tools/<script>.py`; every script supports `--help`.

## How the tools find agents

The tools discover agents instead of listing them: an agent is any directory under `agents/` that
holds an `agent.yaml` manifest. Pass `--agents a,b` to restrict a run to a subset.

For each agent, the tools resolve the configuration with the same load order the agents use, and
the first match wins:

1. the file named by the agent's environment variable (for example `POLDER_FILESYSTEM_CONFIG`;
   the name is the `config_env` entry in `agent.yaml`)
2. `agents/<id>/config.yaml`
3. `agents/<id>/config.example.yaml`

Relative paths in a configuration resolve against the directory of that file, so a tool finds the
same database, shards, and media store as the running agent. When `POLDER_PROFILE` is set, the
profile's overlay for the agent is applied first.

The project root comes from `POLDER_ROOT`, or from the nearest directory above the working
directory that contains a `profiles/` directory or a `polder.yaml`. Tools that read local data
accept `--root` to point at another installation.

## Overview

| Tool | Purpose | Writes |
|---|---|---|
| `config-snapshot.py` | Record the effective configuration of a machine | A YAML file |
| `verify-embedding-parity.py` | Check a shared embedding server against the reference model | Nothing |
| `bench-embedding.py` | Find the best thread count and batch size | Nothing |
| `checkpoint-dbs.py` | Fold the SQLite WAL back so the `.db` files are safe to copy | Databases |
| `prune-media.py` | Delete orphaned images from the media stores | Media files (dry run by default) |
| `media-stats.py` | Report image size and pixel distributions | Nothing |
| `eval-media.py` | Score whether images are found through the live agents | Nothing |
| `run-pipelines.py` | Run the ingest pipelines one after another | What the pipelines write |

## Configuration snapshots

Profiles in `profiles/` are sparse overlays, so they do not show what a machine really runs. A
snapshot captures the result: the base configuration plus the overlay, for every agent.

```bash
uv run python tools/config-snapshot.py --profile <profile-id>      # profiles/snapshots/<id>-<date>.yaml
uv run python tools/config-snapshot.py --profile <profile-id> --stdout > machine-a.yaml
```

Commit a snapshot next to an `EXTRACTION_VERSION` or `EMBEDDING_VERSION` bump to keep a record of
the model and settings that produced that version, or diff two snapshots to compare machines.

Secrets never appear: the snapshot reads the files before `${ENV_VAR}` resolution, and keys with
names such as `password`, `token`, `secret`, or `api_key` are redacted anyway.

## Embedding parity check

Before an agent sends embeddings to a shared embedding server, prove that the server's vectors
match the local reference model. Query encoding through the server must agree with the vectors
already stored in the shards.

```bash
uv run --package polder-agent-confluence --extra local-models \
    uv run python tools/verify-embedding-parity.py --agent confluence
```

The check encodes built-in synthetic sentences on both sides and compares them by cosine
similarity. It also tests long, chunk-sized texts, because the two engines cut over-long input at
different points: only text that is cut on the model's token boundary first can match. The script
exits 0 on PASS (minimum cosine of 0.995 for short texts and for token-cut long texts) and 1 on
FAIL.

- `--agent <id>` takes `service_url`, `model`, `max_seq_length`, and `chunk_max_chars` from that
  agent's configuration. Agents can use different `max_seq_length` values, so run the check once
  per distinct value.
- On FAIL, leave `embeddings.service_url` empty and `embeddings.service_for_rebuild` at `false`.
- The reference model must already be in the local Hugging Face cache; the script never downloads.
- `--sentences-file` adds phrases in your corpus language; the built-in set is English.

## Embedding benchmark

`bench-embedding.py` measures chunks per second for a range of thread counts (and optionally
batch sizes) on synthetic text, in one subprocess per measurement.

```bash
uv run --package polder-agent-confluence --extra local-models \
    uv run python tools/bench-embedding.py --agent confluence --threads 8,16,24 --quick
```

The output ends with the setting to apply, for example
`export POLDER_CONFLUENCE_EMBED_THREADS=16`. No code change is needed. Do not run it while a
pipeline is running. The model, sequence length, and default batch size come from the chosen
agent's `embeddings` section.

## Database checkpointing

The agents keep SQLite in WAL mode, so recent writes sit in a `<db>-wal` file. Copying only the
`.db` file (a backup, a move to another machine) then captures an incomplete state.

```bash
uv run python tools/checkpoint-dbs.py --report   # look only
uv run python tools/checkpoint-dbs.py --check    # checkpoint + PRAGMA quick_check
uv run python tools/checkpoint-dbs.py --deep     # checkpoint + full integrity_check (slow)
```

Stop the agent servers and any ingest run first. If another process still has a database open,
the checkpoint reports `busy` and the script exits 1, which makes it a safe gate in a backup
script. It reads PRAGMA results only, never row content.

## Media pruning and statistics

Harvested images live in a content-addressed store (`media.dir`). When a page, issue, or file
leaves the corpus, its references go away but the image bytes stay. `prune-media.py` finds the
orphans and removes them together with their OCR sidecars and thumbnails.

```bash
uv run python tools/prune-media.py           # dry run: report only
uv run python tools/prune-media.py --apply   # delete
```

Safeguards: databases open read-only and are never modified; temporary `.part` files are never
touched; and `--apply` refuses to delete a store where every file is an orphan (usually an empty
or restored database) unless you add `--force`. If the read-only open fails because of a leftover
WAL, run `checkpoint-dbs.py` first.

`media-stats.py` reports the byte and pixel distribution per agent, how many images have no
recorded dimensions, and which `media.max_pixels` value would reject nothing today. Use it to
choose a threshold; a stricter value changes what gets indexed and needs an
`EXTRACTION_VERSION` bump and a re-ingest. `--json` gives machine-readable output.

## Media evaluation

`eval-media.py` asks a small question set to the live agents and scores findability (R1), image
attachment (R2), and boilerplate leakage (R3). The dataset format, scoring rules, and a synthetic
example are documented in `eval/README.md` and `eval/media-questions.example.yaml`.

```bash
cp eval/media-questions.example.yaml eval/media-questions.yaml   # then edit
uv run python tools/eval-media.py --json eval-run.json
```

Run it after changing OCR, harvest filters, retrieval weights, or embeddings, and compare the JSON
outputs between runs.

## Running pipelines

`run-pipelines.py` runs each agent's console script (`uv run polder-<id>-pipeline`) in sequence.
Pipelines run one at a time on purpose, because embedding is memory-intensive.

```bash
uv run python tools/run-pipelines.py                      # every agent
uv run python tools/run-pipelines.py --agents jira        # one agent
uv run python tools/run-pipelines.py --rebuild-only       # rebuild FAISS shards, no ingest
uv run python tools/run-pipelines.py --dry-run            # partition report only
uv run python tools/run-pipelines.py --profile <profile-id>
```

`--profile` sets `POLDER_PROFILE` for the agent subprocesses and first prints which of the
profile's endpoints answer. `--force-full` is only passed to agents whose pipeline supports it.

Exit codes per agent: `0` success, `2` warning (no source material found while the database
already holds content, which usually means the exports were not copied onto this machine), anything
else is a failure. The script exits 1 if any agent failed and 0 otherwise, so a warning does not
block a scheduled run but is listed in the summary.
