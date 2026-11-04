# 0001. Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-04

## Context

Polder is meant to grow through outside contributions. Contributors need to understand why the
public contracts (agent manifest, HTTP API, system profiles) look the way they do before they
propose changes.

## Decision

We record significant technical decisions as architecture decision records in `docs/adr/`,
numbered sequentially. Each one covers context, decision, and consequences. ADRs are immutable once
accepted. A later ADR supersedes an earlier one instead of editing it.

A decision is significant when it changes a public contract, adds a runtime dependency, affects
security or data flow, or would be expensive to reverse.

## Consequences

- Design discussions have a permanent, reviewable home.
- Contributors pay a small cost: writing a short ADR alongside larger changes.
