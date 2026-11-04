"""Settings of the rerank service.

Precedence, highest first: environment variables with the prefix ``POLDER_RERANK_``, the
``rerank`` section of the platform config file (see :mod:`polder_sdk.platform_config`), and the
defaults below. The section uses camelCase keys because the API gateway reads the same file;
they map onto the snake_case fields here (``modelName`` -> ``model_name``).

The model name is configurable so operators can swap cross-encoders without code changes. The
default model is multilingual and Apache-2.0 licensed.
"""

from __future__ import annotations

from typing import Any

from pydantic import Field, field_validator
from pydantic.alias_generators import to_snake
from pydantic.fields import FieldInfo
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

from polder_sdk.net import require_loopback as _require_loopback
from polder_sdk.platform_config import load_section

SECTION = "rerank"
DEFAULT_MODEL = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"
# Pinned commit of DEFAULT_MODEL; must match tools/models.yaml so the offline cache resolves it.
DEFAULT_MODEL_REVISION = "1427fd652930e4ba29e8149678df786c240d8825"


def require_loopback(host: str) -> str:
    """Return ``host`` if it is a loopback address; raise ``ValueError`` otherwise."""
    return _require_loopback(host, "rerank")


class _PlatformSectionSource(PydanticBaseSettingsSource):
    """Settings source backed by this service's section of the platform config file."""

    def __init__(self, settings_cls: type[BaseSettings]) -> None:
        super().__init__(settings_cls)
        self._values = {to_snake(key): value for key, value in load_section(SECTION).items()}

    def get_field_value(self, field: FieldInfo, field_name: str) -> tuple[Any, str, bool]:
        return self._values.get(field_name), field_name, False

    def __call__(self) -> dict[str, Any]:
        return {
            name: self._values[name]
            for name in self.settings_cls.model_fields
            if name in self._values
        }


class RerankSettings(BaseSettings):
    """Runtime configuration of the rerank service."""

    model_config = SettingsConfigDict(
        env_prefix="POLDER_RERANK_",
        env_file=None,
        extra="ignore",
        protected_namespaces=(),
    )

    # Loopback only; enforced by the validator below.
    host: str = "127.0.0.1"
    port: int = Field(default=8004, ge=1, le=65535)
    model_name: str = DEFAULT_MODEL
    # Hugging Face revision (commit) to load. Pinned so the service loads exactly the snapshot
    # that tools/download-models.py fetched; empty means the repository's default branch.
    model_revision: str = DEFAULT_MODEL_REVISION
    # Documents returned when the request carries no ``topK``.
    top_k_after_rerank: int = Field(default=5, ge=1)
    # Maximum tokens per (query, document) pair. Most snippets are shorter than 512 tokens;
    # a conservative default keeps latency bounded on CPU.
    max_length: int = Field(default=512, ge=1)
    # Torch intra-op threads for scoring. 0 = auto: 1 on macOS (fork safety), half the logical
    # cores elsewhere.
    torch_num_threads: int = Field(default=0, ge=0)

    @field_validator("host")
    @classmethod
    def _host_is_loopback(cls, value: str) -> str:
        return require_loopback(value)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Environment variables win over the platform config file."""
        return (init_settings, env_settings, _PlatformSectionSource(settings_cls))


def get_settings() -> RerankSettings:
    """Build a fresh settings instance (cheap; no global cache by design)."""
    return RerankSettings()
