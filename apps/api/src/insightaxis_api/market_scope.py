"""The product's four supported venue and instrument pairs."""

import json
import re
from importlib.resources import files

from fastapi import HTTPException

MARKETS = json.loads(files("insightaxis_api").joinpath("market_registry.json").read_text(encoding="utf-8"))
ACTIVE_MARKETS = {(market["venue"], market["symbol"]): market for market in MARKETS}


def active_market(venue: str, symbol: str) -> bool:
    return (venue, symbol) in ACTIVE_MARKETS


def require_active_market(venue: str, symbol: str) -> None:
    if not active_market(venue, symbol):
        raise HTTPException(404, "Market not supported. Choose BTC, ETH, gold, or silver.")


def matching_markets(query: str, asset_class: str | None = None) -> list[dict]:
    compact = re.sub(r"[^a-z0-9]", "", query.casefold())
    if not compact:
        return []
    return [
        market for market in MARKETS
        if (asset_class is None or market["assetClass"] == asset_class)
        and (
            compact == re.sub(r"[^a-z0-9]", "", market["symbol"].casefold())
            or any(alias.startswith(compact) for alias in market["aliases"])
        )
    ]
