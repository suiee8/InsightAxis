"""Named exchange products used by the Atlas and global heatmap."""

from typing import NamedTuple

from .base import AssetClass


class ExchangeAsset(NamedTuple):
    name: str
    asset_class: AssetClass
    aliases: tuple[str, ...]


EXCHANGE_ASSETS: dict[tuple[str, str], ExchangeAsset] = {
    ("gate", "AAPLX/USDT"): ExchangeAsset("Apple xStock", "equity", ("AAPL",)),
    ("gate", "MSFTX/USDT"): ExchangeAsset("Microsoft xStock", "equity", ("MSFT",)),
    ("gate", "NVDAX/USDT"): ExchangeAsset("NVIDIA xStock", "equity", ("NVDA",)),
    ("gate", "AMZNX/USDT"): ExchangeAsset("Amazon xStock", "equity", ("AMZN",)),
    ("gate", "GOOGLX/USDT"): ExchangeAsset("Alphabet xStock", "equity", ("GOOGL", "Google")),
    ("gate", "METAX/USDT"): ExchangeAsset("Meta xStock", "equity", ("META",)),
    ("gate", "TSLAX/USDT"): ExchangeAsset("Tesla xStock", "equity", ("TSLA",)),
    ("gate", "SPYX/USDT"): ExchangeAsset("SPDR S&P 500 ETF xStock", "etf", ("SPY", "^GSPC", "S&P 500")),
    ("gate", "QQQX/USDT"): ExchangeAsset("Invesco Nasdaq-100 ETF xStock", "etf", ("QQQ", "^NDX", "Nasdaq")),
    ("binance", "PAXG/USDT"): ExchangeAsset("PAX Gold token", "commodity", ("Gold", "GC=F")),
    ("binance", "EUR/USDT"): ExchangeAsset("Euro / Tether", "forex", ("EUR", "EURUSD=X")),
}
