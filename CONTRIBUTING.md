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
change as carefully as you would your own code. Assistants follow [AGENTS.md](AGENTS.md); Claude
Code also picks up the shared settings, skills, and subagents in `.claude/` (see
[CLAUDE.md](CLAUDE.md)).

## Development setup

Prerequisites:

- [uv](https://docs.astral.sh/uv/) 0.9 or newer (it manages Python 3.12+ for you)
- Node.js 24 LTS (22.22+ works) and pnpm via Corepack (`corepack enable`)
- A C/C++ toolchain for native Node modules (`better-sqlite3`): Xcode Command Line Tools on macOS,
  `build-essential` and Python 3 on Debian/Ubuntu, Visual Studio Build Tools on Windows
- Git 2.40 or newer
- `python3` on PATH for the repository scripts (`tools/*.py`); on Windows use `py -3`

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
python3 tools/check_public_hygiene.py  # no private IPs, emails, or drive paths
uv run mkdocs build --strict    # documentation
```

Tests must run **offline**. Mock HTTP calls, use temporary directories or in-memory SQLite, and
never depend on downloaded models. A test that needs the optional heavy ML extras (torch,
sentence-transformers) must carry the `heavy` marker; CI runs `-m "not heavy"`, and a dedicated
heavy job is planned. Tests that need the AGPL-licensed PyMuPDF extra carry `agpl` and skip when it
is not installed.

Optional: `uvx pre-commit install` runs ruff and the hygiene check on every commit
(`.pre-commit-config.yaml`).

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

An agent ingests one kind of data source and answers search and ask requests over HTTP. Every
agent adds evaluation and maintenance work, so start with a
[new agent proposal](https://github.com/polder-ai/polder/issues/new?template=new_agent.yml) that
shows the questions it will answer that existing agents can't. New agents are disabled by default.

> [!IMPORTANT]
> Agents are not yet plain plugins. The gateway and the web app still list the three built-in
> agents by name, so adding one touches the files below. Removing these steps is the next
> milestone (see the [architecture overview](docs/architecture/overview.md#agents-and-the-agent-contract)).
> Use the `jira` agent as the reference: `git grep -il jira -- ':!agents/jira'` shows every place.

### 1. The agent itself (`agents/<id>/`)

Copy the structure of `agents/jira` (the smallest agent):

- `agent.yaml`: id, port, entry points, `config_env` (`POLDER_<ID>_CONFIG`), languages.
- `pyproject.toml`: package `polder-agent-<id>`, depends on `polder-sdk`, console scripts
  `polder-<id>-server`, `polder-<id>-pipeline`, `polder-<id>-rebuild-index`.
- `src/polder_agent_<id>/`: config loader (same load order as the other agents), fetcher and
  parser, `rag/` (embedder, index manager, search, synthesize), `server/app.py` (loopback only,
  `POST /search`, `POST /ask`, `GET /healthz`, `GET /media/{id}`), `cli/`, and `locales/en` plus
  `locales/nl`.
- `config.example.yaml`: complete and runnable, `${ENV_VAR}` for secrets.
- `tests/`: offline unit tests; `README.md`: what it indexes, configuration, limitations.

The Python tooling picks the new directory up automatically: the uv workspace, pytest, mypy, and
ruff all use `agents/*` globs.

### 2. Platform wiring (still required by hand)

| Where | What to add |
|---|---|
| `packages/shared-types/src/index.ts` | The id in `AGENT_SOURCES` and the `agent.<id>.fetching/done/skipped` stream phases |
| `apps/api/src/gateway/<id>.client.ts` | A client that calls the agent's `POST /search` and maps hits to `Snippet`s with ids `<prefix>-…` |
| `apps/api/src/gateway/gateway.tokens.ts`, `gateway.module.ts`, `gateway.service.ts` | Register and call the client |
| `apps/api/src/config/configuration.ts` | The `agents.<id>` section (endpoint, timeout, `topK`) and its default port |
| `apps/api/src/access/access.errors.ts` | The display label in `SOURCE_LABELS` |
| `apps/web/public/i18n/{en,nl}/common.json` | `common.sources.<id>` |
| `apps/web/public/i18n/{en,nl}/chat.json` | `chat.thinking.phase.<id>Fetching/Done/Skipped` |
| `apps/web/src/app/components/sources-list.component.ts`, `thinking-indicator.component.ts` | The source label and phase keys |
| `polder.example.yaml` | `agents.<id>` with endpoint, `timeoutMs`, and `topK` |
| `tools/run-all.yaml` | A service entry: `type: uv`, `command: polder-<id>-server`, `port`, `restart: on-failure` |
| `tools/eval-media.py` | Only if the agent serves media: its request protocol in `SOURCES` |

Optional: add the agent's overrides to the system profiles in `profiles/`, and list its modules in
the gradual-typing override in `pyproject.toml` (`[[tool.mypy.overrides]]`) if they are not yet
fully annotated.

### 3. Check

Run every check from [Running the checks locally](#running-the-checks-locally), start the stack
with `tools/run-all.py`, index a small synthetic corpus, and ask a question in the web app.

## Adding a system profile

A system profile is a sparse YAML overlay that tunes Polder for a hardware class: runtimes, models,
thread counts, batch sizes. Profiles may only override keys that already exist in the base
configuration. An unknown key is an error, not a no-op.

Profiles maintained by the project live in `profiles/`; contributed profiles go into
`profiles/community/`. The rules and every field are documented in
[`profiles/README.md`](profiles/README.md), and CI validates each profile against the agents'
example configurations.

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
3. After merge: tag `vX.Y.0` on `main` and push the tag. (A release workflow that builds and
   publishes artifacts from the tag is planned; until it exists, the tag is the release.)
4. Merge `release/X.Y` back into `develop`.

Hotfixes follow the same steps from `hotfix/X.Y.Z`, branched from `main`.
