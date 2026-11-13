---
name: release
description: >
  Prepare a release or hotfix branch per the Gitflow in CONTRIBUTING.md: version bump in every
  package, changelog, and the merge and tag steps. For maintainers. Only runs when invoked as
  /release; never starts on its own.
argument-hint: '[version, e.g. 0.2.0 or 0.1.1 for a hotfix]'
disable-model-invocation: true
---

# Prepare a release

The process is in `CONTRIBUTING.md`, section "Releases (maintainers)". Read it first. The target
version is `$ARGUMENTS`; if it is empty, ask. Confirm each step that changes a shared branch with
the user before running it. Never push, tag, or merge without an explicit yes for that step.

## 1. Branch

- Release: `release/X.Y` from an up-to-date `develop`.
- Hotfix: `hotfix/X.Y.Z` from `main`.

Check `git status` first; the working tree must be clean.

## 2. Bump versions

Every workspace package carries the version. `pyproject.toml` and `agent.yaml` use the PEP 440
form (`0.2.0a1`); `package.json` uses the SemVer form (`0.2.0-alpha.1`). Find each one:

```bash
git grep -n -E '^version|"version"' -- '*/pyproject.toml' '*/*/pyproject.toml' '*/package.json' '*/*/package.json' 'agents/*/agent.yaml'
```

Leave the workspace root `pyproject.toml` (`0.0.0`, not published) alone. Then refresh the lock
file with `uv lock` and check that the diff only changes Polder package versions.

## 3. Changelog

- Move the **Unreleased** entries to `## [X.Y.Z] - YYYY-MM-DD` and leave an empty
  **Unreleased** heading above it.
- Collapse the branch diary: one initiative is one entry; a regression introduced and fixed
  before the release never reached a user, so drop it; state dependency bumps as the net change.
- Update the compare links at the bottom of the file.

## 4. Verify and commit

Run `/verify` with every check, including `uv run mkdocs build --strict`. Commit as
`chore(release): X.Y.Z` with `git commit -s`.

## 5. Hand over

Give the maintainer the remaining steps, in order, without running them:

1. Open a pull request from the release branch into `main` (merge commit, not squash).
2. After the merge, tag `vX.Y.Z` on `main` and push the tag.
3. Merge the release branch back into `develop`.
