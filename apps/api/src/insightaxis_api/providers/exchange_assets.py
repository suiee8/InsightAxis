"""Display metadata for the four active exchange markets."""

from typing import NamedTuple

from ..market_scope import ACTIVE_MARKETS
from .base import AssetClass


class ExchangeAsset(NamedTuple):
    name: str
    asset_class: AssetClass
    aliases: tuple[str, ...]


EXCHANGE_ASSETS = {
    key: ExchangeAsset(
        product["name"] + (" · USDT perpetual" if product["marketType"] == "perp" else ""),
        product["assetClass"],
        tuple(product["aliases"]),
    )
    for key, product in ACTIVE_MARKETS.items()
}
