# 0002. Apache-2.0 license with DCO sign-off

- **Status:** Accepted
- **Date:** 2026-11-04

## Context

Polder's primary users are organizations that run it on their own infrastructure. Their legal
teams need a familiar, permissive license with a clear patent position. The main dependencies
(llama.cpp, FAISS, FastAPI, Angular, NestJS) use MIT or Apache-2.0 licenses.

We considered:

- **MIT:** permissive and simple, but without an explicit patent grant.
- **AGPL-3.0:** prevents closed SaaS forks, but many companies forbid it internally, which works
  against adoption.
- **Apache-2.0:** permissive with an explicit patent grant and patent-retaliation clause. Widely
  approved by corporate legal teams.

For contributions, a Contributor License Agreement adds friction and paperwork. The Developer
Certificate of Origin gives the same provenance assurance with a single commit trailer.

## Decision

- The project is licensed under **Apache-2.0**.
- Contributions require a **DCO sign-off** (`Signed-off-by:`) on every commit, enforced by CI.
  We do not use a CLA.
- Model weights are never committed. Profiles reference models, and each model entry records its
  license.

## Consequences

- Companies can adopt, modify, and embed Polder with little legal review.
- Others may build proprietary products on top of Polder. We accept this in exchange for adoption.
- Dependencies with strong copyleft licenses (GPL, AGPL) need explicit review, which the dependency
  review check enforces on pull requests.
