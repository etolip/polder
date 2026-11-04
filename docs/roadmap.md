# Roadmap

This roadmap describes intent, not commitments. Discuss changes in
[GitHub Discussions](https://github.com/polder-ai/polder/discussions).

## v0.1.0: first usable release

**Goal:** a new user can run Polder on a laptop from the README alone, index a folder of
documents, and chat with cited answers.

- [x] Repository skeleton: license, governance, Gitflow, CI, security scanning, docs site
- [ ] `polder-sdk`: config loader with strict keys, system profile overlays, device detection,
      OpenAI-compatible inference and embedding clients, chunking, vector shard store
- [ ] Agent contract v1: `agent.yaml` manifest, HTTP API (OpenAPI), shared contract test suite
- [ ] Agents: file shares (PDF, Office, HTML, text with OCR), wiki exports, issue-tracker backups
- [ ] Services: answer fusion with citation validation, cross-encoder reranking, document tools
- [ ] Web UI and API gateway with generic OpenID Connect and a local single-user mode
- [ ] System profiles v1: CPU-only, Apple Silicon, AMD unified memory, NVIDIA
- [ ] Process supervisor for native installs and a `docker compose` quickstart
- [ ] English UI with an i18n layer

## v0.2.0: monitoring and domain packs

- [ ] Source monitor agent: watches public sources (RSS, SRU, SPARQL), classifies new items
      with a local LLM, and keeps an audit trail
- [ ] Domain packs: taxonomy, prompts, keywords, and sources as configuration, with a gold
      evaluation set per pack
- [ ] Digest service: scheduled summaries and operational alerts over email, Slack, and Teams
- [ ] Hybrid retrieval (BM25 plus dense with reciprocal rank fusion) and retrieval eval sets

## Later

- More runtimes as plugins (vLLM, MLX, LM Studio)
- Query routing across agents
- Signed releases and SBOMs for every image
- Helm chart
