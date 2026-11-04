# Polder

**Reclaim your AI from the cloud.**

Polder is a local-first, self-hosted AI platform for organizations that want to use large language
models on their own data without handing that data to a cloud AI vendor.

!!! warning "Pre-alpha"
    All v0.1 components work, and the quickstart has been verified end to end on macOS (Apple
    Silicon). Contracts are still changing before v0.1.0. The
    [architecture overview](architecture/overview.md) separates what runs today from the target
    design, and the [roadmap](roadmap.md) lists what is left.

## What Polder does

- **Chat over your own knowledge.** Ask a question once. Polder searches every connected source
  (file shares, wiki exports, issue-tracker backups) and answers with citations you can click
  through, in English or Dutch.
- **Agents for each data source.** Every source is an independent agent with its own index and
  update schedule. Today there are three; making new ones plain plugins is the next milestone.
- **Runs on what you have.** System profiles tune runtimes and models for CPU-only machines,
  Apple Silicon, and AMD unified memory (an NVIDIA profile is planned).
- **Offline by design.** No telemetry and no runtime downloads. Services listen on loopback unless
  you explicitly expose them over TLS.

## Where to go next

- [README quickstart](https://github.com/polder-ai/polder#quickstart): run it on your machine
- [Architecture overview](architecture/overview.md): what runs today, the target design, and the
  security model
- [Architecture decision records](adr/index.md): why things are the way they are
- [Contributing guide](https://github.com/polder-ai/polder/blob/develop/CONTRIBUTING.md): how to
  propose agents, system profiles, and fixes
