# Polder

**Reclaim your AI from the cloud.**

Polder is a local-first, self-hosted AI platform for organizations that want to use large language
models on their own data without handing that data to a cloud AI vendor.

!!! warning "Pre-alpha"
    The repository currently contains the project skeleton. The first functional release, v0.1.0,
    is in progress. See the [roadmap](roadmap.md).

## What Polder will give you

- **Chat over your own knowledge.** Ask a question once. Polder searches every connected source
  (file shares, wiki exports, issue trackers) and answers with citations you can click through.
- **Agents for each data source.** Every source is an independent agent with its own index and
  update schedule. You can add new ones as plugins.
- **Runs on what you have.** System profiles tune runtimes and models for CPU-only machines,
  Apple Silicon, AMD, and NVIDIA hardware.
- **Offline by design.** No telemetry and no runtime downloads. Services listen on loopback unless
  you explicitly expose them over TLS.

## Where to go next

- [Architecture overview](architecture/overview.md): components, contracts, and the security model
- [Architecture decision records](adr/index.md): why things are the way they are
- [Contributing guide](https://github.com/polder-ai/polder/blob/develop/CONTRIBUTING.md): how to
  propose agents, system profiles, and fixes
