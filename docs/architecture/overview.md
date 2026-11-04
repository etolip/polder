# Architecture overview

!!! note "Status"
    This document describes the target architecture for v0.1. Sections marked *draft* are open
    for discussion and may change before the release.

## Goals

1. **Data sovereignty.** Documents, embeddings, prompts, and answers never leave infrastructure
   the operator controls, unless the operator explicitly enables an external provider.
2. **Pluggability.** New data sources, hardware setups, and model runtimes are added as plugins
   with documented contracts, without changes to the core.
3. **Ordinary hardware.** Useful on a CPU-only machine, and faster with Apple Silicon, AMD unified
   memory, or NVIDIA GPUs.
4. **Operability.** Every service reports health, logs structured JSON, and recovers on its own
   after downtime.

## Non-goals

- Training or fine-tuning models.
- A hosted SaaS offering.
- Multi-tenant isolation between organizations in one installation.

## Components

```
                ┌────────────────────────────────────────────────────────────┐
  browser ──TLS─┤ web (Angular)  ──>  api gateway (NestJS)                   │
                │                        │  auth (OIDC), RBAC, audit, SSE    │
                │                        ▼                                   │
                │                  fan-out to agents ──> rerank ──> fusion   │
                │                        │                            │      │
                │      ┌─────────────────┼──────────────┐             ▼      │
                │      ▼                 ▼              ▼        local LLM   │
                │  agent: files    agent: wiki    agent: issues   (OpenAI-   │
                │      │                 │              │        compatible) │
                │      └──── embeddings server + vector shards ───┘          │
                └────────────────────────── loopback ────────────────────────┘
```

| Layer | Responsibility |
|---|---|
| **Web** | Chat UI with streaming answers, clickable citations, admin screens |
| **API gateway** | Authentication, role-based access to sources, rate limits, audit log, fan-out |
| **Agents** | Ingest one kind of source, keep a sharded vector index, answer `search` and `ask` |
| **Rerank** | Cross-encoder rescoring so hits from different agents become comparable |
| **Fusion** | Builds one grounded answer from the top hits and validates `[n]` citations |
| **Inference** | Any OpenAI-compatible server (llama.cpp, Ollama, LM Studio, MLX, vLLM) |
| **Embeddings** | A shared embedding server, so agents don't each load their own model |
| **SDK** | Shared Python code: config, profiles, clients, chunking, shard storage |

## Agent contract (draft)

An agent is a directory under `agents/` with a manifest:

```yaml
# agents/filesystem/agent.yaml
id: filesystem
version: 0.1.0
display_name: File shares
capabilities: [search, ask, ingest, media]
shard_unit: domain
port: 7777
health: /healthz
entrypoints:
  server: polder_agent_filesystem.server:main
  ingest: polder_agent_filesystem.pipeline:main
config_schema: config.schema.json
```

The SDK provides the ingestion pipeline. The agent supplies three pieces:

- `Source.scan()` finds documents.
- `Parser.extract()` returns `Document(doc_key, shard_key, title, text, metadata, images, updated)`.
- `Linker.url(hit)` builds a deep link back to the source.

Chunking, embedding, incremental index rebuilds, routing, synthesis, and the HTTP server come
from the SDK.

Every agent serves the same versioned HTTP API:

| Endpoint | Purpose |
|---|---|
| `POST /v1/search` | Ranked hits in one shared shape (see `@polder-ai/shared-types`) |
| `POST /v1/ask` | Hits plus a synthesized answer |
| `GET /healthz` | Shard sizes, index freshness, embedding and LLM reachability |
| `GET /v1/media/{sha256}` | Content-addressed images referenced by hits |
| `POST /v1/admin/run`, `/v1/admin/rebuild-index` | Operator actions, API-key protected |

The gateway, supervisor, and setup tooling discover agents from their manifests. Adding an agent
never requires editing a hardcoded list.

## System profiles (draft)

A system profile is a **sparse overlay** on the base configuration for one hardware class:

- It may only override keys that already exist. An unknown key is an error, not a no-op.
- It declares `match` predicates (platform, CPU, memory, accelerator), and Polder warns when the
  running machine doesn't match.
- It configures typed `runtimes` (for example, `llama.cpp` with GPU offload, or `ollama`) and
  components by plugin id.
- Throughput measurements live in a separate `measured:` block, so settings stay readable.
- The effective configuration is logged at startup, with secrets redacted.

## Configuration and secrets

- Agents have their own configuration file. Platform services (fusion, rerank, document tools,
  the API gateway) share `polder.yaml` in the project root, one top-level section each;
  `POLDER_CONFIG` points elsewhere, and `polder.example.yaml` is the documented starting point.
- Each component has one configuration file, validated against a schema at startup. Unknown keys
  and invalid values stop the process.
- Secrets and host-specific values are `${ENV_VAR}` references. An unset variable without a default
  is a startup error (`polder_sdk.env.resolve_env_refs`).
- All environment variables share the `POLDER_` prefix and are documented in one table.

## Security model

- **Loopback by default.** Agents and internal services bind to `127.0.0.1`. Only the web app and
  the API gateway may listen on the network, and only with TLS configured.
- **No runtime downloads.** Models are fetched explicitly by the operator and verified against
  SHA-256 checksums. At runtime the stack runs with model hubs set to offline mode.
- **Prompt-injection hygiene.** Retrieved content is delimited and escaped before it reaches a
  prompt. Answers may only cite hits that were actually retrieved.
- **External providers are opt-in.** Calls to hosted LLM APIs are disabled by default, isolated
  from local data paths, and audited when enabled.

## Quality, safety, and observability (draft)

These are design commitments for v0.1. The detailed designs will be recorded as ADRs.

- **Access control travels with the data.** Every `Document` carries an access list. Agents filter
  by the caller's groups before ranking, so a user never receives, or pays latency for, a hit they
  may not see. Source-level role access in the gateway stays as a second layer.
- **Metadata from day one.** Timestamps, author, source URL, access list, and the heading path are
  part of the `Document` contract and are inherited by every chunk. Adding them later would mean
  re-indexing every corpus.
- **Guardrails are a pipeline, and they run locally.** Input guards (prompt-injection heuristics,
  PII redaction) and output guards (citation validation, PII checks) are pluggable and configured
  per deployment, so organization-specific compliance rules are configuration, not code. Every
  block or "don't know" ends in a clear fallback answer.
- **Observability is not telemetry.** Tracing uses OpenTelemetry, is off by default, and exports
  only to a collector the operator runs. Spans cover each agent's retrieval, reranking, and fusion
  (latency, token counts, hit ids). Prompt and chunk *content* is recorded only when explicitly
  enabled, with redaction and a retention limit.
- **Evaluate before optimizing.** Each agent ships a synthetic evaluation set (retrieval
  recall@k and MRR), and an end-to-end set checks answer citations. CI runs them against a tiny
  model, and maintainers run them nightly against real models. Latency work starts from measured
  per-stage p50/p95, for example prompt-prefix caching and model routing per system profile.
- **Every structured output is validated.** Structured LLM output is decoded against a JSON schema
  and validated with Pydantic. Every call has a timeout and a request deadline, and each backend
  has a concurrency cap that answers `429` with `Retry-After` instead of queueing without limit.

## Deployment

- **Quickstart:** `docker compose --profile cpu up` (or `--profile gpu`).
- **Native:** a process supervisor starts, restarts, and stops all services. It ships with
  templates for systemd (Linux), launchd (macOS), and Task Scheduler (Windows).
