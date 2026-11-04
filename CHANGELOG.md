# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Repository skeleton: Apache-2.0 license, governance and contribution guides, Gitflow branch model.
- `polder-sdk` Python package with strict `${VAR}` environment reference resolution.
- `polder-sdk`: system profile overlays, device detection, OpenAI-compatible inference and
  embedding clients, VLM OCR with a configurable description language, chunking, document
  context, retrieval boosts, language detection, shard metadata and incremental shard reuse,
  media store, and decompression-bomb guard.
- `polder-sdk`: `locale` message catalogs (English reference language with per-key fallback) for
  prompts, UI strings, and fallback answers.
- `polder-agent-filesystem`: file-share agent (PDF, Office, HTML, text, structured files, images
  with OCR) with domain sharding, secret redaction, scheduled ingestion, and search/ask endpoints.
  English and Dutch catalogs. PyMuPDF is an opt-in extra (`pdf-fallback-agpl`) because of its
  AGPL license.
- `polder-sdk`: `platform_config` for the shared `polder.yaml` (one section per service, `${VAR}`
  references resolved per section).
- `polder-fusion`, `polder-rerank`, `polder-document-tools`: platform services for grounded answer
  fusion with citation validation, cross-encoder reranking, and on-demand document tools (first tool:
  country of origin and dispatch from PDFs). Configuration lives in the root `polder.example.yaml`.
- `polder-sdk`: `net.require_loopback`, and an optional `model` name for the inference clients.

- `polder-agent-confluence`: wiki-export agent (Confluence XML/ZIP, PDF spaces, loose files, optional
  REST sync) with per-space shards, media and OCR, English and Dutch catalogs.
- `polder-agent-jira`: issue-tracker backup agent (Jira XML) with per-project shards, attachments and
  OCR, English and Dutch catalogs.

- Operator tooling: `tools/setup.py` bootstrap (uv, pnpm, llama.cpp, models per profile),
  `setup-llama.py` with SHA256-pinned llama.cpp release downloads (no vendored binaries),
  `download-models.py` with a license per model and opt-in for restricted licenses, and the
  `run-all.py` process supervisor with a single service-type table.
- System profiles `cpu-16gb`, `strix-halo-128gb` and `apple-silicon-36gb`, plus a
  `profiles/community/` convention; every committed profile is validated in CI.
- Maintenance tools (config snapshots, embedding parity, DB checkpoints, media pruning and stats,
  media evals, pipeline runner) that discover agents from their `agent.yaml`.
- Deploy templates: a hardened systemd unit for the inference tiers and Windows scheduled-task
  scripts.

### Security

- Fusion escapes the user question and the previous answer like retrieved snippets, so neither can
  close its prompt envelope.
- Internal services refuse to start on a non-loopback host.
- The confluence and jira agents' web pages escape every interpolated value (previously titles,
  answers, and URLs could inject HTML), and jira search no longer blocks the event loop.
- `@polder-ai/shared-types` TypeScript package with the draft v1 search hit contract.
- Public-hygiene check that blocks private IP addresses, non-example email addresses, and Windows
  drive paths from being committed.
- GitHub Actions workflows for CI (Python, TypeScript, docs, hygiene) and security scanning.
- Documentation site (MkDocs Material) with the architecture overview and initial ADRs.
