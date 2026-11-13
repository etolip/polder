---
name: add-profile
description: >
  Add or change a system profile: a sparse YAML overlay in profiles/ that tunes runtimes, models,
  threads, and batch sizes for one hardware class. Use when the user wants Polder tuned for their
  hardware, or edits a file under profiles/.
argument-hint: '[profile-id]'
---

# Add or change a system profile

`profiles/README.md` defines the schema, the overlay rules, and the contribution checklist. Read
it first and follow it; this skill only adds how to carry it out. The profile id is `$ARGUMENTS`.

## 1. Gather

Ask for the hardware class, not the machine: CPU, memory, GPU or accelerator, OS version, and the
role (`serving` or `ingest`). Name the profile after the class: platform or vendor, then memory
size (for example `intel-arc-32gb`). Never record hostnames, user names, IP addresses, or
personal paths.

## 2. Write

- New classes go into `profiles/community/<id>.yaml`. Copy the structure of the closest existing
  profile in `profiles/`.
- Override only keys that exist in the agents' `config.example.yaml`, each with a one-line reason
  in a comment. Never add a key, and never make code branch on a profile id.
- Put measured numbers only in `measured:`, with date, tool versions, and method. Use
  `measured: {}` when nobody has measured yet. Never invent numbers.
- A new model also goes into `tools/models.yaml` with its `license`. Check that the license allows
  the intended use, and add a `license_warning` for restricted terms.

## 3. Check

```bash
uv run pytest packages/sdk/tests/test_profile.py -q
python3 tools/check_public_hygiene.py
```

Then run `/verify`. Report that the profile was validated against the base configurations but
not measured on the hardware, unless the user supplied measurements.
