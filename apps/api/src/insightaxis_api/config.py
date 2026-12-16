"""Runtime settings. Every value can be set from the environment (prefix ``IA_``) or ``.env``."""

from __future__ import annotations

from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

KNOWN_VENUES = ("binance", "bybit", "okx", "coinbase", "gate", "yahoo")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="IA_", env_file=".env", extra="ignore", hide_input_in_errors=True
    )

    app_mode: Literal["local", "demo", "private-host"] = Field(
        "local", validation_alias=AliasChoices("APP_MODE", "app_mode")
    )
    auth_secret: SecretStr | None = Field(default=None, validation_alias="AUTH_SECRET")
    allowed_emails: str = Field(default="", validation_alias="ALLOWED_EMAILS")
    workspace_owner: str = Field(default="", validation_alias="WORKSPACE_OWNER_EMAIL")
    env: str = "dev"
    log_level: str = "INFO"
    # Exact origins allowed for CORS and for WebSocket Origin checks. No wildcards.
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )
    # Per-client token bucket for /api/*: sustained requests per minute and burst size.
    rate_limit_per_min: int = Field(default=600, ge=1)
    rate_limit_burst: int = Field(default=120, ge=1)
    # Market-data providers to enable.
    venues: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["binance"]
    )
    # OKX is off by default: its REST API timed out from the network this was built on.
    # IA_ENABLE_OKX=true adds it to the venues above (listing "okx" in IA_VENUES also works).
    enable_okx: bool = False
    ccxt_timeout_ms: int = Field(default=10_000, ge=1000, le=60_000)
    max_candles_per_request: int = Field(default=5000, ge=10, le=20_000)
    data_dir: Path = Path("data")
    quant_research_dir: Path | None = None
    evidence_dir: Path | None = None
    evidence_end: date = date(2025, 3, 1)
    # Backend relay (fallback live feed for venues the browser cannot reach).
    relay_max_clients: int = Field(default=50, ge=1)
    relay_max_streams_per_client: int = Field(default=24, ge=1)
    relay_poll_seconds: float = Field(default=15.0, ge=2.0)
    relay_linger_seconds: float = Field(default=30.0, ge=0.0)

    # AI providers (bring your own key). The master secret encrypts saved keys. When unset, a random one is
    # in the data directory. Set it, and keep it outside the data volume, for a stronger setup.
    master_secret: SecretStr | None = None
    # Allow provider URLs on private networks and plain http to them (Ollama on another machine).
    # Link-local and cloud-metadata addresses stay blocked either way.
    ai_allow_private_urls: bool = False
    ai_timeout_s: float = Field(default=60.0, ge=5.0, le=300.0)

    # Largest request body any route accepts (bytes).
    max_body_bytes: int = Field(default=1_500_000, ge=10_000)
    # Access token for routes that use stored keys or change data (all but market data).
    # Unset: a random one is created in `api_token_file` on first start. The web server reads the same value.
    api_token: SecretStr | None = None
    api_token_file: Path | None = None
    # Octal permissions for a new token file. Docker shares it with the web container through a volume that
    # only those two containers mount, so compose sets 644 there.
    api_token_file_mode: str = "600"  # noqa: S105 (file permissions, not a secret)
    # Verdict ledger: how often open verdicts are checked against new bars.
    approved_holdout_file: Path | None = None
    ledger_interval_s: float = Field(default=300.0, ge=5.0)
    learning_shadow_enabled: bool = True
    learning_loss_threshold: float = Field(default=0.20, gt=0, le=0.20)
    learning_reject_threshold: float = Field(default=0.30, gt=0, le=0.30)
    learning_review_provider_enabled: bool = False
    # Alerts. Web Push needs no key from you: a VAPID identity is created in the data directory.
    # The subject must be a mailto: or https: URL that push services can contact.
    vapid_subject: str = "mailto:insightaxis@example.invalid"
    # Optional Telegram delivery. Keep the token here, never in the browser.
    telegram_bot_token: SecretStr | None = None
    telegram_chat_id: str | None = None
    # Extra push-service hosts (for a private push relay). Browsers' own services are always allowed.
    push_extra_hosts: Annotated[list[str], NoDecode] = Field(default_factory=list)

    @field_validator("cors_origins", "venues", "push_extra_hosts", mode="before")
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

    @field_validator("venues")
    @classmethod
    def _known_venues(cls, v: list[str]) -> list[str]:
        bad = [x for x in v if x not in KNOWN_VENUES]
        if bad:
            raise ValueError(f"unknown venues {bad}; choose from {list(KNOWN_VENUES)}")
        return v

    @model_validator(mode="after")
    def _okx_switch(self) -> Settings:
        if self.enable_okx and "okx" not in self.venues:
            self.venues = [*self.venues, "okx"]
        return self

    @property
    def db_path(self) -> Path:
        return self.data_dir / "ohlcv.duckdb"

    @property
    def token_path(self) -> Path:
        return self.api_token_file or self.data_dir / "api.token"

    @property
    def ai_db_path(self) -> Path:
        return self.data_dir / "ai.sqlite"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
