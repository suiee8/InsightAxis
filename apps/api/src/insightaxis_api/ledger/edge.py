"""Trust decisions from an operator-verified final-holdout record and live paper results."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

UNVALIDATED = "Unvalidated"
REPLAY_VALIDATED = "Validated in replay"
FORWARD_VALIDATED = "Validated in forward paper test"
MIN_FORWARD = 100

log = logging.getLogger(__name__)


class ApprovedHoldout(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    split: Literal["untouched_final_holdout"]
    approval_reference: str = Field(min_length=1)
    fingerprint: str = Field(pattern=r"^[0-9a-f]{16}$")
    markets: set[str] = Field(min_length=3)
    trades: int = Field(ge=0)
    assets: int = Field(ge=0)
    regimes: int = Field(ge=0)
    mean_r: float
    mean_r_95: tuple[float, float]
    dsr: float = Field(ge=0, le=1)
    declared_trials: Literal[21]
    mean_r_2x_cost: float
    positive_assets: int = Field(ge=0)
    paper_start_ms: int = Field(gt=0)
    fee_bps: float = Field(ge=0, le=500)
    slippage_bps: float = Field(ge=0, le=500)

    @property
    def passed(self) -> bool:
        lo, hi = self.mean_r_95
        return (
            self.trades >= 300
            and 3 <= self.assets <= len(self.markets)
            and self.regimes >= 2
            and self.mean_r > 0
            and 0 <= lo <= self.mean_r <= hi
            and self.dsr >= 0.95
            and self.mean_r_2x_cost > 0
            and self.positive_assets <= self.assets
            and 3 * self.positive_assets >= 2 * self.assets
        )

    def matches(self, row: dict[str, Any]) -> bool:
        market = f"{row['venue']}/{row['symbol']}/{row['timeframe']}"
        return self.fingerprint == row.get("engine_fingerprint") and market in self.markets

    def status(self, rows: list[dict[str, Any]]) -> str:
        if not self.passed:
            return UNVALIDATED
        values = [
            float(row["net_r"])
            for row in rows
            if self.matches(row)
            and row["created_at"] >= self.paper_start_ms
            and row["status"] == "resolved"
            and row["net_r"] is not None
            and row["fee_bps"] == self.fee_bps
            and row["slippage_bps"] == self.slippage_bps
        ]
        lo, hi = self.mean_r_95
        if len(values) >= MIN_FORWARD and lo <= sum(values) / len(values) <= hi:
            return FORWARD_VALIDATED
        return REPLAY_VALIDATED


def load_holdout(path: Path | None) -> ApprovedHoldout | None:
    if path is None:
        return None
    try:
        return ApprovedHoldout.model_validate_json(path.read_bytes())
    except (OSError, ValidationError):
        log.error("Approved holdout evidence could not be loaded; edge status is Unvalidated")
        return None
