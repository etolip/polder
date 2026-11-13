# 0005. Trunk-based development

- **Status:** Accepted. Supersedes [0003](0003-gitflow-branching-model.md).
- **Date:** 2026-11-13

## Context

[ADR 0003](0003-gitflow-branching-model.md) chose Gitflow: a `main` branch with released code only,
and a `develop` branch as the default branch and integration point. That model suits teams that
ship several supported versions in parallel and stabilize releases on a branch for weeks.

Polder has one maintainer. It has no forks and no open pull requests yet, and it has published one
alpha release. Gitflow adds work for every release (a release branch, two merges, a back-merge)
and has three effects we do not want:

- A visitor who opens the repository sees `develop`, which holds unreleased code, as the default
  branch.
- Repository tooling that runs only on the default branch, such as dependency security updates and
  supply-chain scoring, covers `develop` and not the branch that is released.
- Contributors must learn a branch model that exists to solve problems the project does not have.

Changing the branch model costs little today. It costs more once outside contributors have forks
and open pull requests.

## Decision

We use trunk-based development with short-lived branches:

- `main` is the default branch and the only long-lived branch.
- Contributors branch from `main` with `feature/*`, `fix/*`, `docs/*`, or `ci/*` and open pull
  requests against `main`. Pull requests are squash-merged. The PR title must follow Conventional
  Commits, because it becomes the commit message.
- A release is a version-bump commit on `main` with the message `chore(release): X.Y.Z`. An
  annotated tag `vX.Y.Z` marks that commit.
- A `release/X.Y` branch exists only when an older release line needs a patch. A maintainer creates
  it from the tag of that line. The fix lands on `main` first and is cherry-picked onto the
  release branch.
- `develop` is retired. The existing tag `v0.1.0-alpha.1` stays where it is.

The review rule from ADR 0003 carries over: changes to `main` go through pull requests with passing
CI and one approving review from a code owner.

## Consequences

- Visitors, dependency tooling, and security scanning all see the same branch, and it is the branch
  that gets released.
- A release takes one pull request and one tag. There is no back-merge.
- `main` is no longer always a released version. The README must tell users to check out a release tag
  (`git checkout vX.Y.Z`) to run a release, and to treat `main` as work in progress.
- A broken commit on `main` is visible to everyone until someone fixes it. We rely on required CI
  checks and review to keep that rare, and we fix a broken `main` before anything else.
- Patching an old release line costs more than under a hotfix branch, because the fix is
  cherry-picked. We accept this because we expect few such patches.
- Contribution rules, the release steps, and the maintainer skills are updated in
  [CONTRIBUTING.md](https://github.com/polder-ai/polder/blob/main/CONTRIBUTING.md). Changing the
  default branch and deleting `develop` on GitHub are maintainer actions outside this repository's
  files.

## Alternatives considered

- **Keep Gitflow (ADR 0003).** Nothing changes for contributors and `main` stays a released
  version. We rejected it because the release ceremony and the unreleased default branch cost more
  than they give a project with one maintainer and one release line.
- **Gitflow with `main` as the default branch.** Visitors would see released code, but pull
  requests would still need a manual retarget to `develop`, because GitHub opens them against the
  default branch. Dependency updates would target `main` and need a back-merge into `develop`.
  We rejected it because it keeps the complexity of two branches and adds mismatches between them.
