<p align="center"><img src="docs/brand/polder-logo.svg" alt="Polder" width="320"></p>

<p align="center"><strong>Reclaim your AI from the cloud.</strong></p>

Polder is a local-first, self-hosted AI platform for organizations that want to use large language
models on their own data without handing that data to a cloud AI vendor. It runs open-weight models
on hardware you already own, keeps every service on infrastructure you control, and works fully
offline when it has to.

> [!IMPORTANT]
> **Status: pre-alpha.** This repository currently holds the project skeleton: governance, CI, the
> Python SDK seed, and the TypeScript workspace. The first functional release (v0.1.0) is in progress.
> See the [roadmap](docs/roadmap.md).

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

## Planned architecture (v0.1)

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
| Agents | `agents/` *(v0.1)* | Retrieval agents that ingest a data source and answer over HTTP |
| Services | `services/` *(v0.1)* | Fusion, reranking, document tools |
| Apps | `apps/` *(v0.1)* | Web UI and API gateway |
| System profiles | `profiles/` *(v0.1)* | Hardware-specific overlays (runtimes, models, threads, batch sizes) |

The design rationale lives in [`docs/architecture/overview.md`](docs/architecture/overview.md) and
the [architecture decision records](docs/adr/).

## Development

Prerequisites: [uv](https://docs.astral.sh/uv/) (Python 3.12+), Node.js 24 LTS, and pnpm via
Corepack.

```bash
uv sync --all-packages        # Python workspace and dev tools
corepack enable && pnpm install
uv run pytest                 # Python tests
pnpm -r test                  # TypeScript tests
uv run mkdocs serve           # documentation site
```

## Contributing

Contributions are welcome, especially new agents, system profiles for hardware we don't have, and
documentation. Start with [CONTRIBUTING.md](CONTRIBUTING.md). We use Gitflow: open pull requests
against `develop`. All commits need a DCO sign-off (`git commit -s`).

Please read our [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described
in [SECURITY.md](SECURITY.md).

## License

Polder is licensed under the [Apache License 2.0](LICENSE). Model weights are not part of this
repository and remain subject to their own licenses.
