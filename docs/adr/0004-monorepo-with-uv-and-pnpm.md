# 0004. Monorepo with uv and pnpm workspaces

- **Status:** Accepted
- **Date:** 2026-11-04

## Context

Polder combines Python components (SDK, agents, services) with TypeScript components (web app,
API gateway, shared types). The public contracts between them must evolve together, and a
contributor adding an agent should be able to run every check with one clone.

Python components have very different dependency weights. Some need only the standard library.
Others need torch and FAISS.

## Decision

- One repository with two workspaces:
  - **uv** for Python. Each agent and service is a workspace member with its own
    `pyproject.toml` and depends on `polder-sdk` through `[tool.uv.sources]`. Heavy ML
    dependencies are optional extras, so light components and their tests stay fast.
  - **pnpm** (through Corepack) for TypeScript, covering `packages/*` and `apps/*`.
- Lockfiles (`uv.lock`, `pnpm-lock.yaml`) are committed, and CI installs with `--locked` /
  `--frozen-lockfile`.
- Shared tool configuration (ruff, mypy, pytest) lives in the root `pyproject.toml`.
- No Git LFS. Large artifacts (models, runtime binaries) are downloaded and verified by checksum,
  which keeps forks and source archives complete.

## Consequences

- A cross-cutting change (for example, a contract change in the SDK and the gateway) is one PR.
- Contributors need both uv and Node.js, even if they only touch one side. The CI jobs and the
  contributing guide make it clear which checks apply to which paths.
