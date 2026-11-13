# Tutorial: get your first cited answer

In this tutorial you clone Polder, set it up on one laptop, index eight sample documents, ask a
question about them, and see which document the answer cites. You follow one path and type every
command as shown.

Polder is in alpha. The path below has been verified on macOS with Apple Silicon. Linux and
Windows have not been verified yet, so the page shows the Windows form where it differs and
[Troubleshooting](troubleshooting.md) lists the messages you may meet.

Four terms you will see:

- A **profile** is a small YAML file that tunes Polder for one class of hardware. You use
  `cpu-16gb`: one machine with 16 GB of RAM, no GPU required. See
  [System profiles](https://github.com/polder-ai/polder/blob/main/profiles/README.md).
- An **agent** is a service that reads one kind of data source and answers search requests. You
  use the `filesystem` agent, which reads a folder of files.
- An **index** is a searchable copy of your documents. Polder cuts each document into chunks and
  stores an **embedding** for each chunk: a list of numbers that represents the meaning of the
  text, so Polder can find passages by meaning and not only by exact words.
- **Ollama** is a program that runs language models on your machine. While indexing, Polder uses
  it to sort files into topics.

## Before you start

Install these first. Each check command prints a version.

| Tool | Minimum | Check |
|---|---|---|
| Git | any recent version | `git --version` |
| Python | 3.12, only to run the setup script | `python3 --version` (Windows: `py -3 --version`) |
| [uv](https://docs.astral.sh/uv/getting-started/installation/) | 0.9 | `uv --version` |
| [Node.js](https://nodejs.org) | 24 LTS (22.22 works) | `node --version` |
| Corepack | ships with Node.js 24 LTS | `corepack --version` |
| A C/C++ toolchain | for one native Node module (`better-sqlite3`) | see below |
| [Ollama](https://ollama.com) | installed **and running** | `ollama --version` |

Toolchain: Xcode Command Line Tools on macOS, `build-essential` and Python 3 on Debian and
Ubuntu, Visual Studio Build Tools on Windows.

Start Ollama before you continue: open the Ollama app, or run `ollama serve` in a terminal and
leave it open. Setup checks that Ollama answers on `http://127.0.0.1:11434` before it downloads
anything.

You also need an internet connection for step 2. Polder never downloads anything after setup.

### What it costs

<!-- numbers: update after the verification run -->

| Kind | What | Download | Disk in the repository | Disk outside the repository | Memory |
|---|---|---|---|---|---|
| GGUF models | `bge-m3-f16` (1.16 GB) and `Qwen3.5-4B-Q4_K_M` (2.74 GB) | 3.90 GB | 3.63 GiB (`models/`) | none | not measured per kind |
| Hugging Face snapshots | reranker (about 0.49 GB) and bge-m3 tokenizer files (about 22 MB) | about 0.5 GB | none | about 0.5 GB (Hugging Face cache) | not measured per kind |
| Ollama model | `qwen3:4b` | to be measured | none | to be measured (Ollama store) | not measured per kind |
| llama.cpp | one archive for your OS, 12 to 24 MB | 12 to 24 MB | unpacked size to be measured (`runtime/`) | none | not measured per kind |
| Python and Node packages | `.venv/`, `node_modules/` | to be measured | to be measured | uv and pnpm caches: to be measured | not measured per kind |
| **Total, previous release (measured)** | `0.1.0-alpha.1` on the `cpu-16gb` profile | about 11 GB | 5.5 GiB | 8 GiB | 12.6 GB with the stack running |
| **Total, this release (expected)** | previous release minus the smaller reranker download (3.2 GiB) | about 7.6 GB | about 5.5 GiB | about 4.8 GiB | 12.6 GB, expected unchanged |

Sizes of the GGUF files, the reranker, the tokenizer files, and the llama.cpp archives come from
`size` and the comments in `tools/models.yaml` and from `tools/llama.yaml`. The totals for the
previous release come from one measured run on a fresh clone (the disk figure inside the
repository is the measured total minus the figure outside it); the "this release" row is derived
from them. GB is 10^9 bytes and GiB is 2^30 bytes. The 16 GB profile leaves about 3 GB of memory
for everything else, so close other heavy programs while Polder runs. For where each part lands,
see [What lives where](what-lives-where.md).

## 1. Get the code

```bash
git clone https://github.com/polder-ai/polder.git
cd polder
git checkout "$(git describe --tags --abbrev=0)"
```

The `main` branch is work in progress. The last command checks out the newest release tag instead
([ADR 0005](adr/0005-trunk-based-development.md)). Git then reports a "detached HEAD". That is
expected. On Windows, run these commands in PowerShell or Git Bash.

## 2. Set up

Make `pnpm` available at the version the repository pins, then run setup:

```bash
corepack enable
python3 tools/setup.py --profile cpu-16gb --with-ollama
```

On Windows, use `py -3` in place of `python3`.

Setup checks uv, Node.js, pnpm, and that Ollama answers. If a check fails, it stops before it
downloads anything. Then it installs the Python and Node packages, downloads llama.cpp and the
models for `cpu-16gb` (checked against pinned checksums), pulls the Ollama model, and creates
`agents/filesystem/config.yaml` from `agents/filesystem/config.example.yaml`. That file points the
agent at the sample corpus in `examples/corpus/`.

Setup ends with `done. Next:` and the command for step 3. A failed setup is safe to run again:
each step reuses what is already in place.

## 3. Start Polder

```bash
python3 tools/run-all.py --profile cpu-16gb
```

On Windows, use `uv run python tools/run-all.py --profile cpu-16gb`.

Leave this terminal open. It runs every service and prints their output. You will see two
notices that the `confluence` and `jira` agents are skipped, because they have no `config.yaml`
of their own. That is expected: this tutorial uses only the `filesystem` agent.

The models take a while to load. Check that the inference server and the embedding server are
ready. Each answers `{"status":"ok"}` once its model is loaded and HTTP 503 while it loads (on
Windows PowerShell, type `curl.exe`):

```bash
curl http://127.0.0.1:8005/health
curl http://127.0.0.1:8010/health
```

## 4. Index the sample corpus

Open a second terminal in the same `polder` folder. Select the profile for this terminal, then run
the pipeline, which reads the files, sorts them into topics with Ollama, and builds the index:

```bash
export POLDER_PROFILE=cpu-16gb
uv run polder-filesystem-pipeline
```

In Windows PowerShell, set the profile with `$env:POLDER_PROFILE = "cpu-16gb"` instead of
`export`.

This is the slowest step. First the output shows a line that starts with `[pipeline] done`: the
files are read and sorted. Then the index is built, which ends with a `=== Summary ===` table that
lists the number of vectors per topic. Wait until your prompt comes back. If an error appears
instead, see [Troubleshooting](troubleshooting.md).

## 5. Ask a question

Open <http://127.0.0.1:4200>. On loopback the app runs in single-user mode, so there is no
sign-in. Type this question, one of the demo questions in the
[sample corpus guide](https://github.com/polder-ai/polder/blob/main/examples/README.md):

> How quickly must the on-call engineer acknowledge a SEV1 page?

The answer says within 10 minutes and that the pager then escalates to the secondary. Under it,
the citation names the document `oncall-runbook.md`. That is the point of Polder: every answer
points back to the file it came from.

Now ask something the documents cannot answer:

> What is the salary range for a senior engineer?

No sample document mentions salaries, so a grounded answer says it found nothing and does not
invent a figure.

## 6. Stop Polder

Go to the first terminal and press Ctrl+C once. Polder waits up to 20 seconds for the services to
shut down cleanly.

## Where to go next

- To index your own folder, set `POLDER_FILESYSTEM_ROOT` to its absolute path in the terminal
  where you run `uv run polder-filesystem-pipeline`, then run the pipeline again. The agent
  indexes the file types enabled under `parsers.extensions` in
  `agents/filesystem/config.yaml`, which includes `.txt` and `.md`.
- To find out what Polder put on your disk, and how to remove it, read
  [What lives where](what-lives-where.md).
- If something went wrong, read [Troubleshooting](troubleshooting.md).
- To see how the services fit together, read the [architecture overview](architecture/overview.md)
  and [Running the platform](operations/run-all.md).
