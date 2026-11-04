# Community profiles

System profiles contributed by the community for hardware classes the maintainers don't run
themselves. They follow the same schema and rules as the profiles one level up; see
[../README.md](../README.md) for both and for the contribution checklist.

- One file per hardware class: `<id>.yaml`, with `profile.id` equal to the file name.
- Settings only: no hostnames, user names, personal paths, or machine names.
- Measurements go in the top-level `measured:` block, with the date and tool versions.
- The profile tests validate every file here against the agents' `config.example.yaml`.

Use one by pointing Polder at this directory:

```bash
POLDER_PROFILES_DIR=profiles/community POLDER_PROFILE=<id> uv run polder-filesystem-pipeline
```
