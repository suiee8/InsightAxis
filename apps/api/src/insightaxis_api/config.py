"""Runtime settings. Every value can be set from the environment (prefix ``IA_``) or ``.env``."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="IA_", env_file=".env", extra="ignore")

    env: str = "dev"
    log_level: str = "INFO"
    # Exact origins allowed for CORS and for WebSocket Origin checks. No wildcards.
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )
    # Per-client token bucket for /api/*: sustained requests per minute and burst size.
    rate_limit_per_min: int = Field(default=240, ge=1)
    rate_limit_burst: int = Field(default=60, ge=1)
    # Venues the history provider may call. Phase 1 ships Binance spot.
    venues: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["binance"])
    ccxt_timeout_ms: int = Field(default=10_000, ge=1000, le=60_000)
    max_candles_per_request: int = Field(default=1000, ge=10, le=5000)

    @field_validator("cors_origins", "venues", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> object:
        """Accept comma-separated strings from the environment for list settings."""
        if isinstance(v, str):
            return [p.strip() for p in v.split(",") if p.strip()]
        return v

    @field_validator("cors_origins")
    @classmethod
    def _no_wildcards(cls, v: list[str]) -> list[str]:
        if any("*" in o for o in v):
            raise ValueError("IA_CORS_ORIGINS must list exact origins; wildcards are not allowed")
        return v


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
