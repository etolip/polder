# Contributing to Polder

Thanks for your interest in Polder! This guide explains how we work, how to set up a development
environment, and what we expect in a pull request. If anything is unclear, open a
[discussion](https://github.com/polder-ai/polder/discussions). A question is also a contribution.

By participating you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to contribute

| You want to… | Start here |
|---|---|
| Report a bug | [Bug report](https://github.com/polder-ai/polder/issues/new?template=bug_report.yml) |
| Propose a feature | [Feature request](https://github.com/polder-ai/polder/issues/new?template=feature_request.yml) |
| Add a data-source **agent** | [New agent proposal](https://github.com/polder-ai/polder/issues/new?template=new_agent.yml), then [Adding an agent](#adding-an-agent) |
| Add a **system profile** for your hardware | [New system profile](https://github.com/polder-ai/polder/issues/new?template=new_profile.yml), then [Adding a system profile](#adding-a-system-profile) |
| Improve docs | Edit the Markdown under `docs/` and open a PR |
| Report a vulnerability | **Do not open an issue.** Follow [SECURITY.md](SECURITY.md) |

For anything bigger than a bug fix, please open an issue first so we can agree on the approach
before you invest time in it.

## Branching model: Gitflow

We use [Gitflow](https://nvie.com/posts/a-successful-git-branching-model/).

| Branch | Purpose | Branches from | Merges into |
|---|---|---|---|
| `main` | Released code only. Every commit is a tagged release (`vX.Y.Z`). | — | — |
| `develop` | Integration branch and the **default branch**. | — | — |
| `feature/<short-name>` | New functionality | `develop` | `develop` |
| `fix/<short-name>` | Non-urgent bug fixes | `develop` | `develop` |
| `release/<X.Y>` | Release stabilization: version bump, changelog, fixes only | `develop` | `main` **and** `develop` |
| `hotfix/<X.Y.Z>` | Urgent fix for a released version | `main` | `main` **and** `develop` |

**As an outside contributor** you only need the first rows: fork the repository, create a
`feature/*` or `fix/*` branch from `develop`, and open your pull request against `develop`.
Maintainers handle release and hotfix branches.

```bash
git clone https://github.com/<you>/polder.git
cd polder
git remote add upstream https://github.com/polder-ai/polder.git
git fetch upstream
git switch -c feature/my-change upstream/develop
```

Keep your branch up to date by rebasing on `upstream/develop`. Please don't merge `develop` into
your feature branch.

### Merge strategy

- `feature/*` and `fix/*` → `develop`: **squash merge**. The PR title becomes the commit message,
  so it must follow Conventional Commits.
- `release/*` and `hotfix/*` → `main`: **merge commit**, then tagged `vX.Y.Z`. The same branch is
  merged back into `develop`.

## Commit messages: Conventional Commits

We follow [Conventional Commits 1.0](https://www.conventionalcommits.org/en/v1.0.0/):

```
<type>(<optional scope>): <summary in imperative mood>
```

Types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
Common scopes: `sdk`, `agents`, `profiles`, `api`, `web`, `fusion`, `deploy`, `docs`, `ci`.
Mark breaking changes with `!` (for example, `feat(sdk)!: rename ShardStore.open`) and explain them
in a `BREAKING CHANGE:` footer.

## Developer Certificate of Origin (DCO)

We don't require a CLA. Instead, every commit must be signed off under the
[Developer Certificate of Origin](https://developercertificate.org/), certifying that you wrote
the change or otherwise have the right to submit it under the project's license:

```bash
git commit -s -m "feat(agents): add a mailbox agent"
```

This adds a `Signed-off-by: Your Name <you@example.com>` trailer. A pull request check enforces it.
To fix a missing sign-off, run `git rebase --signoff upstream/develop` and force-push.

If an AI assistant helped write your change, you are still the author who signs off. Review the
change as carefully as you would your own code.

## Development setup

Prerequisites:

- [uv](https://docs.astral.sh/uv/) 0.9 or newer (it manages Python 3.12+ for you)
- Node.js 24 LTS and pnpm via Corepack (`corepack enable`)
- Git 2.40 or newer

```bash
uv sync --all-packages          # create .venv with every workspace package and dev tool
corepack enable && pnpm install # TypeScript workspace
```

### Running the checks locally

CI runs these same checks. Run them before you push:

```bash
uv run ruff check .             # lint
uv run ruff format --check .    # formatting (run without --check to fix)
uv run mypy                     # type check
uv run pytest                   # Python tests
pnpm -r lint && pnpm -r test && pnpm -r build
python tools/check_public_hygiene.py   # no private IPs, emails, or drive paths
uv run mkdocs build --strict    # documentation
```

Tests must run **offline**. Mock HTTP calls, use temporary directories or in-memory SQLite, and
never depend on downloaded models. Tests that need heavy ML dependencies (torch, faiss) carry the
`heavy` marker and run in a dedicated CI job.

## Pull request checklist

- [ ] The PR targets `develop` (or a `release/*` branch for release fixes).
- [ ] The title follows Conventional Commits.
- [ ] Every commit is signed off (DCO).
- [ ] Tests cover the change and pass locally.
- [ ] User-facing changes have an entry under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
- [ ] Docs are updated (US English).
- [ ] No secrets, private hostnames, internal IP addresses, real email addresses, or real data.
      Use `example.com`, `*.example.test`, and the [RFC 5737](https://www.rfc-editor.org/rfc/rfc5737)
      documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`).
- [ ] No model weights, binaries, indices, or databases. Large artifacts are downloaded and
      verified by checksum, never committed.

A maintainer reviews every PR. We aim to respond within a week. If you hear nothing, feel free to ping.

## Adding an agent

An agent ingests one kind of data source and answers search and ask requests over HTTP. Agents are
plugins: adding one must not require changes to the core.

> [!NOTE]
> The agent contract (manifest schema, HTTP API, and contract test suite) lands in v0.1. Until then,
> open a [new agent proposal](https://github.com/polder-ai/polder/issues/new?template=new_agent.yml)
> so we can shape the contract around real use cases.

An agent will consist of:

- `agents/<id>/agent.yaml`: manifest (id, version, capabilities, port, entry points, config schema)
- `agents/<id>/pyproject.toml`: depends on `polder-sdk`
- `agents/<id>/src/`: a `Source`, a `Parser`, and a `Linker`. The SDK handles chunking, embedding,
  storage, retrieval, and the server.
- `agents/<id>/config.example.yaml`: a complete, runnable example configuration
- `agents/<id>/tests/`: unit tests plus the shared contract test suite
- `agents/<id>/eval/`: a small synthetic corpus and questions with their expected documents, used
  to measure retrieval quality (recall@k, MRR) in CI
- `docs/agents/<id>.md`: what it indexes, how to configure it, and known limitations

Every `Document` must carry its metadata (timestamps, author, source URL) and, if the source has
permissions, an access list. Retrieval filters on it before ranking.

Every agent adds evaluation and maintenance work. We add one when real questions need it, so the
proposal should show the questions it will answer that existing agents can't. New agents are
disabled by default.

## Adding a system profile

A system profile is a sparse YAML overlay that tunes Polder for a hardware class: runtimes, models,
thread counts, batch sizes. Profiles may only override keys that already exist in the base
configuration. An unknown key is an error, not a no-op.

> [!NOTE]
> The profile schema lands in v0.1. Community profiles will live in `profiles/community/`.

A good profile PR includes:

- The hardware: CPU, RAM, GPU or accelerator, OS version
- Only settings, no machine names, hostnames, or personal paths
- A separate `measured:` block with the date, tool versions, and the throughput you observed
- Models with licenses that allow the intended use (check the model card)

## Style

- **Python:** 3.12+, type hints on public APIs, docstrings on modules and public functions, `ruff`
  for lint and format. Use dataclasses or Pydantic models for structured data. Use logging, not
  `print()`, in library code.
- **TypeScript:** strict mode, ESM, no `any` in public types.
- **Documentation:** US English, sentence-case headings, and runnable examples.
- **Configuration:** no hardcoded paths, hostnames, or thresholds in code. Put them in config, with
  secrets as `${ENV_VAR}` references.

## Releases (maintainers)

1. `git switch -c release/X.Y develop`
2. Bump versions, move **Unreleased** to `## [X.Y.0] - YYYY-MM-DD` in the changelog, open a PR
   into `main`.
3. After merge: tag `vX.Y.0` on `main` and push the tag. The release workflow builds the artifacts.
4. Merge `release/X.Y` back into `develop`.

Hotfixes follow the same steps from `hotfix/X.Y.Z`, branched from `main`.
