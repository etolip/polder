# 0003. Gitflow branching model

- **Status:** Superseded by [0005](0005-trunk-based-development.md)
- **Date:** 2026-11-04

## Context

Polder ships versioned releases that operators install and pin. Operators need a stable `main`
that only contains released code, while development continues in parallel. Contributors work from
forks.

## Decision

We use Gitflow:

- `main` contains released code only. Each merge into `main` is tagged `vX.Y.Z` (SemVer).
- `develop` is the default branch and the target for all contributor pull requests.
- `feature/*` and `fix/*` branch from `develop` and are squash-merged back. The PR title must follow
  Conventional Commits, because it becomes the commit message.
- `release/X.Y` branches from `develop` for stabilization, then merges into `main` (tagged) and
  back into `develop`.
- `hotfix/X.Y.Z` branches from `main` and merges into `main` and `develop`.

Both `main` and `develop` are protected: changes go through pull requests with passing CI and one
approving review from a code owner.

## Consequences

- Operators can track `main` or a tag and only ever receive releases.
- Fork PRs target `develop` automatically, because it is the default branch.
- Release and hotfix merges need care (two merges). The steps are documented in CONTRIBUTING.md.
