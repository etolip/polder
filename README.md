<p align="center"><img src="docs/brand/polder-logo.svg" alt="Polder" width="320"></p>

<p align="center"><strong>Reclaim your AI from the cloud.</strong></p>

Polder is a local-first, self-hosted AI platform for organizations that want to use large language
models on their own data without handing that data to a cloud AI vendor. It runs open-weight models
on hardware you already own, keeps every service on infrastructure you control, and works fully
offline when it has to.

> [!IMPORTANT]
> **Status: pre-alpha.** All v0.1 components are in the repository and their test suites pass. The
> quickstart below has been verified end to end on macOS (Apple Silicon) with the `cpu-16gb`
> profile and the file-share agent; Linux and Windows have not been verified yet. Some contracts
> (agent registry, generic OpenID Connect) are still being finalized, so expect breaking changes
> until v0.1.0. See the [roadmap](docs/roadmap.md).

## Why "Polder"?

A polder is land reclaimed from the sea and protected by dikes. Polder does the same for your AI
stack: it brings it back from the cloud and keeps your data behind your own walls. The Dutch
*polder model*, which means reaching decisions through consensus, is also how we want this project to grow.

## Principles

- **Local-first.** Inference, embeddings, and retrieval run on your machines. Services bind to
  loopback by default.
- **Offline-capable.** No telemetry, no runtime model downloads, no calls home. Air-gapped
  deployments are a first-class target.
- **Pluggable.** Data sources are *agents* and hardware setups are *system profiles*. Both are
  plugins with a documented contract, so you can add your own without touching the core.
- **Hardware-aware.** The same stack runs on a CPU-only laptop, Apple Silicon, AMD, or an
  NVIDIA workstation. A system profile picks the right runtimes, models, and batch sizes.
- **Vendor-neutral.** Every model backend speaks the OpenAI-compatible API (llama.cpp, Ollama,
  LM Studio, MLX, vLLM).

## Architecture (v0.1)

```
            ┌──────────────────────────── your network ────────────────────────────┐
  browser ──┤  web (Angular) ──> api gateway (NestJS) ──> fusion ──> local LLM       │
            │                         │                    │                         │
            │                         ├──> agent: file shares ──┐                    │
            │                         ├──> agent: wiki export ──┼──> embeddings      │
            │                         └──> agent: issue tracker ┘   + vector shards  │
            └──────────────────────────────────────────────────────────────────────┘
```

| Component | Location | Purpose |
|---|---|---|
| Python SDK | [`packages/sdk`](packages/sdk) | Shared config, profiles, inference and embedding clients, chunking, shard storage |
| Shared types | [`packages/shared-types`](packages/shared-types) | TypeScript contracts shared by the web app, API, and agents |
| Agents | [`agents/`](agents) | `filesystem`, `confluence`, and `jira`: ingest a source, keep vector shards, answer over HTTP |
| Services | [`services/`](services) | Fusion (grounded, cited answers), reranking, document tools |
| Apps | [`apps/`](apps) | Web UI (Angular) and API gateway (NestJS) |
| System profiles | [`profiles/`](profiles) | Hardware-specific overlays (runtimes, models, threads, batch sizes) |
| Tooling | [`tools/`](tools) | Setup, process supervisor (`run-all.py`), model downloads, maintenance |
| Deployment | [`deploy/`](deploy) | Hardened systemd unit for inference, Windows scheduled tasks |

The design rationale lives in [`docs/architecture/overview.md`](docs/architecture/overview.md) and
the [architecture decision records](docs/adr/).

## Quickstart

Prerequisites: [uv](https://docs.astral.sh/uv/) (Python 3.12+), Node.js 24 LTS (22.22+ works),
pnpm via Corepack, a C/C++ toolchain for one native Node module (see
[CONTRIBUTING](CONTRIBUTING.md#development-setup)), and [Ollama](https://ollama.com) (the file-share agent classifies documents
with a small local model). Pick the [system profile](profiles/README.md) closest to your hardware;
`cpu-16gb` runs everything on one machine.

```bash
python3 tools/setup.py --profile cpu-16gb --with-ollama   # uv sync, pnpm, llama.cpp, ~4 GB of models
cp agents/filesystem/config.example.yaml agents/filesystem/config.yaml
#   point sources.roots in agents/filesystem/config.yaml at your documents
POLDER_PROFILE=cpu-16gb python3 tools/run-all.py          # starts every service; keep it running
```

The first start takes a minute or two while the models load. Then, in a second terminal, index
your documents:

```bash
POLDER_PROFILE=cpu-16gb uv run polder-filesystem-pipeline
```

Open <http://127.0.0.1:4200> and ask a question. On loopback the app runs in single-user mode
without sign-in. Platform settings live in [`polder.example.yaml`](polder.example.yaml); copy it to
`polder.yaml` to change them. See [deployment](docs/deployment.md) and the
[process supervisor](docs/operations/run-all.md) for details.

## Development

```bash
uv sync --all-packages        # Python workspace and dev tools
corepack enable && pnpm install
uv run pytest                 # Python tests
pnpm -r test                  # TypeScript tests
uv run mkdocs serve           # documentation site
```

## Contributing

Contributions are welcome, especially new agents, system profiles for hardware we don't have, and
documentation. Start with [CONTRIBUTING.md](CONTRIBUTING.md). We use trunk-based development:
open pull requests against `main`. All commits need a DCO sign-off (`git commit -s`).

Please read our [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described
in [SECURITY.md](SECURITY.md).

## License

Polder is licensed under the [Apache License 2.0](LICENSE). Model weights are not part of this
repository and remain subject to their own licenses.
