# polder-sdk

Shared Python library for Polder agents and services.

> [!NOTE]
> Pre-alpha. The SDK grows during v0.1. It will hold the configuration loader, system profile
> overlays, device detection, OpenAI-compatible inference and embedding clients, chunking, and
> vector shard storage.

## Available today

### Environment references

Configuration files reference secrets and per-host values as `${NAME}` or `${NAME:-default}`.
`resolve_env_refs` resolves them recursively and **fails loudly** on missing variables, so an unset
secret can never end up as a literal placeholder string at runtime.

```python
from polder_sdk.env import resolve_env_refs

config = resolve_env_refs({"smtp": {"password": "${SMTP_PASSWORD}", "port": "${SMTP_PORT:-587}"}})
```

Write `$${` to produce a literal `${`.
