"""Prompts for LLM domain classification.

The prompt text lives in the message catalog (``locales/<language>/classifier.yaml``); the
domain list is built from the configured taxonomy, so the taxonomy file stays the single source
of truth for domains. Changing the meaning of a prompt requires a CLASSIFICATION_VERSION bump.
"""

from polder_agent_filesystem.config import DomainsConfig
from polder_sdk.locale import Catalog

PROMPT_VERSION = "v1"


def build_system_prompt(domains: DomainsConfig, catalog: Catalog) -> str:
    """System prompt listing every domain with its name and keywords."""
    no_keywords = catalog.get("classifier.no_keywords")
    lines = [
        catalog.get(
            "classifier.domain_line",
            key=d.key,
            name=d.name,
            keywords=", ".join(d.keywords) if d.keywords else no_keywords,
        )
        for d in domains.known
    ]
    return catalog.get(
        "classifier.system_prompt",
        domain_list="\n".join(lines),
        fallback=domains.fallback_domain,
    )


def build_user_message(path: str, filename: str, excerpt: str, catalog: Catalog) -> str:
    """User message carrying one document's path, file name, and text excerpt."""
    return catalog.get("classifier.user_message", path=path, filename=filename, excerpt=excerpt)
