"""Run the real API over an isolated synthetic store for the Phase 11 browser check."""

from __future__ import annotations

import argparse
import math
import time
from pathlib import Path

import uvicorn
from insightaxis_api.config import Settings
from insightaxis_api.feed_integrity import HOLDOUT_END_MS, PRE_HOLDOUT_END_MS
from insightaxis_api.ledger.replay import summarize_run
from insightaxis_api.ledger.store import LedgerStore
from insightaxis_api.main import create_app
from insightaxis_api.timeframes import Timeframe
from pydantic import SecretStr

from apps.api.tests.conftest import FakeProvider

MARKET = {"venue": "binance", "symbol": "BTC/USDT", "timeframe": "1m"}
MINUTE = Timeframe.M1.ms


class FixtureProvider(FakeProvider):
    def __init__(self, now: int) -> None:
        super().__init__(now=now, symbols=("BTC/USDT", "ETH/USDT"))
        self.source = "synthetic-acceptance"
        self.settle_ms = 0

    async def fetch_range(
        self, symbol: str, tf: Timeframe, start: int, end: int
    ) -> list[list[float]]:
        if end >= HOLDOUT_END_MS:
            start = max(start, HOLDOUT_END_MS)
        elif end >= PRE_HOLDOUT_END_MS:
            raise AssertionError("acceptance must never serve the sealed window")
        return await super().fetch_range(symbol, tf, start, end)

    def bar(self, t: int) -> list[float]:
        close = 200 + 10 * math.sin(t / MINUTE / 80) + 8 * math.sin(t / MINUTE / 37)
        return [t, close - 0.25, close + 1, close - 1, close, 20.0, 10.0]


def seed(path: Path, now: int) -> None:
    start = PRE_HOLDOUT_END_MS - 200 * MINUTE
    last = start + 100 * MINUTE
    trades = [
        {
            "created_at": start + i * 2 * MINUTE,
            "exit_ts": start + (i * 2 + 1) * MINUTE,
            "r": 1.1 if i % 3 else -0.9,
            "cost_r": 0.1,
            "segment": "out",
            "outcome": "tp" if i % 3 else "sl",
            "ambiguous": False,
            "side": "long",
            "setup": "fixture",
            "pattern": "none",
            "wave_type": "none",
            "band": "0-20",
            "target1": 216.0,
            "stop": 192.0,
        }
        for i in range(34)
    ]
    summary = summarize_run(
        {
            "first": start - 10 * MINUTE,
            "last": last,
            "split_at": start,
            "open_at_end": 0,
            "trades": trades,
            "counts": {"out": {"decisions": 100}},
        }
    )
    summary.update(
        {
            "pre_holdout": True,
            "provenance": {"resolution_last_ts": last},
            "label": "synthetic-acceptance",
        }
    )
    store = LedgerStore(path / "ledger.sqlite")
    try:
        store.add_run(
            MARKET
            | {
                "fingerprint": "a" * 16,
                "agent_version": "fixture",
                "fee_bps": 10,
                "slippage_bps": 2,
                "first_ts": start - 10 * MINUTE,
                "last_ts": last,
                "split_ts": start,
                "decisions": 100,
                "summary": summary,
            },
            trades,
        )
        for i in range(3):
            opened = now - (9 - i * 2) * MINUTE
            vid = f"synthetic-paper-{i}"
            win = i % 2 == 0
            store.add_ledger(
                MARKET
                | {
                    "verdict_id": vid,
                    "created_at": opened,
                    "bias": "long",
                    "confidence": "low",
                    "source": "engine",
                    "packet_hash": "synthetic",
                    "side": "long",
                    "entry": 200,
                    "stop": 192,
                    "target1": 216,
                    "status": "open",
                    "horizon_bars": 48,
                }
            )
            store.add_paper_position(
                vid, "", 0.005, 0.005, 10, 2, store.paper_version()
            )
            store.update_ledger(
                vid,
                status="resolved",
                outcome="tp" if win else "sl",
                exit_ts=opened + MINUTE,
                exit_price=216 if win else 192,
                r=2 if win else -1,
            )
    finally:
        store.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--port", type=int, default=18131)
    args = parser.parse_args()
    args.data_dir.mkdir(parents=True, exist_ok=True)
    if any(args.data_dir.iterdir()):
        parser.error("only an empty acceptance data directory is supported")
    now = time.time_ns() // 1_000_000
    seed(args.data_dir, now)
    settings = Settings(
        data_dir=args.data_dir,
        api_token=SecretStr("phase11-synthetic-fixture-api-token"),
        cors_origins=["http://127.0.0.1:18130"],
    )
    app = create_app(settings, providers={"binance": FixtureProvider(now)})
    uvicorn.run(app, host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
