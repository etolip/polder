@AGENTS.md

# Claude Code notes

Everything in `AGENTS.md` applies. This part covers only what is specific to Claude Code: the
shared configuration in `.claude/` and how to use it.

## Shared configuration

- `.claude/settings.json` allows the verification commands from `AGENTS.md` without a prompt,
  asks before pushes, destructive git commands, and the tools that download or delete models and
  media, and denies reading model weights, indices, databases, data exports, and secrets.
- Deny rules cover Claude's file tools and simple shell reads such as `cat`. Do not work around
  them with a script or another command: reading a data file sends its contents to the model
  provider, which is exactly what priority 2 forbids. If a task needs data, ask the user for a
  synthetic sample.
- Personal overrides go in `.claude/settings.local.json` and `CLAUDE.local.md`. Both are ignored by
  git; never commit them.

## Skills

| Skill | Use it to |
|---|---|
| `/verify` | Run the checks that apply to the current change and report what ran and what did not |
| `/add-agent` | Add a data-source agent, including the platform wiring that is still manual |
| `/add-profile` | Add or change a system profile and validate it |
| `/release` | Cut a release, or patch an older release line, per `CONTRIBUTING.md` (maintainers, manual only) |

Run `/verify` before you report any change as done.

## Subagents and model routing

The main session plans, briefs, reviews, and integrates. Subagents in `.claude/agents/` do focused
work. The first matching row wins:

| Kind of work | Subagent | Model |
|---|---|---|
| Up to a few lines in one file, docs typos, commits | main session | as started |
| Research: libraries, model licenses, specs, prior art, tracing a flow | `researcher` | `opus` |
| Design across packages, a new contract, an ADR draft | `solution-architect` | `opus` |
| Retrieval, inference, fusion, agent pipelines, concurrency, cross-package changes | `ai-engineer` | `opus` |
| One file, or several that follow an existing sibling | `software-engineer` | `sonnet` |
| Docs, READMEs, changelog, ADR text | `technical-writer` | `sonnet` |
| Review for data sovereignty, network exposure, secrets, prompt injection | `security-reviewer` | `opus` |
| Pull request readiness: conventions, licenses, hygiene, cross-platform fit | `open-source-maintainer` | `sonnet` |

- Raise a row to `ai-engineer` when the change touches a network bind, authentication, a write
  path, or a contract in `packages/shared-types`.
- The agent files name model aliases, not versions, so they follow model upgrades. If your plan
  or provider lacks a model, ask Claude to pass a different `model` when it starts the subagent;
  that per-call choice wins over the file.
- A brief states the goal, the files the agent owns, what to reuse, what not to touch, and how to
  verify. Agents report what they changed, what they did not do, and the commands that still
  need to run.
- Implementation agents may run the project's checks but never commit or push.

## Working style

- For three or more steps, present the plan and wait for approval before you edit.
- Commit only when asked: stage explicit paths (never `git add -A`), use Conventional Commits, and
  sign off with `git commit -s`.
