"""Named exchange products used by the Atlas and global heatmap."""

from typing import NamedTuple

from .base import AssetClass


class ExchangeAsset(NamedTuple):
    name: str
    asset_class: AssetClass
    aliases: tuple[str, ...]


# Candidates are offered only if the venue reports that exact spot listing.
XSTOCK_COMPANIES = {
    "AAPL": "Apple",
    "ABBV": "AbbVie",
    "ABT": "Abbott",
    "ACN": "Accenture",
    "AMD": "Advanced Micro Devices",
    "AMZN": "Amazon",
    "APP": "AppLovin",
    "AVGO": "Broadcom",
    "BAC": "Bank of America",
    "COIN": "Coinbase",
    "COST": "Costco",
    "CRM": "Salesforce",
    "CRWD": "CrowdStrike",
    "CVX": "Chevron",
    "DHR": "Danaher",
    "DIS": "Walt Disney",
    "GOOGL": "Alphabet",
    "HOOD": "Robinhood",
    "IBM": "IBM",
    "INTC": "Intel",
    "JNJ": "Johnson & Johnson",
    "JPM": "JPMorgan Chase",
    "KO": "Coca-Cola",
    "LLY": "Eli Lilly",
    "MA": "Mastercard",
    "MCD": "McDonald's",
    "META": "Meta",
    "MRK": "Merck",
    "MSFT": "Microsoft",
    "MSTR": "Strategy",
    "NFLX": "Netflix",
    "NVDA": "NVIDIA",
    "ORCL": "Oracle",
    "PEP": "PepsiCo",
    "PFE": "Pfizer",
    "PG": "Procter & Gamble",
    "PLTR": "Palantir",
    "PM": "Philip Morris",
    "TMO": "Thermo Fisher Scientific",
    "TSLA": "Tesla",
    "UNH": "UnitedHealth",
    "V": "Visa",
    "WMT": "Walmart",
    "XOM": "Exxon Mobil",
}

EXCHANGE_ASSETS: dict[tuple[str, str], ExchangeAsset] = {
    ("gate", f"{ticker}X/USDT"): ExchangeAsset(
        f"{name} xStock", "equity", (ticker, "Google") if ticker == "GOOGL" else (ticker,)
    )
    for ticker, name in XSTOCK_COMPANIES.items()
}
EXCHANGE_ASSETS.update(
    {
        ("gate", "SPYX/USDT"): ExchangeAsset("SPDR S&P 500 ETF xStock", "etf", ("SPY", "^GSPC", "S&P 500")),
        ("gate", "QQQX/USDT"): ExchangeAsset(
            "Invesco Nasdaq-100 ETF xStock", "etf", ("QQQ", "^NDX", "Nasdaq")
        ),
        ("gate", "DIAX/USDT"): ExchangeAsset(
            "SPDR Dow Jones Industrial Average ETF xStock", "etf", ("DIA", "^DJI", "Dow Jones")
        ),
        ("gate", "IWMX/USDT"): ExchangeAsset(
            "iShares Russell 2000 ETF xStock", "etf", ("IWM", "^RUT", "Russell 2000")
        ),
        ("gate", "GLDX/USDT"): ExchangeAsset("SPDR Gold Shares xStock", "etf", ("GLD",)),
        ("binance", "PAXG/USDT"): ExchangeAsset("PAX Gold token", "commodity", ("Gold", "GC=F")),
        ("binance", "EUR/USDT"): ExchangeAsset("Euro / Tether", "forex", ("EUR", "EURUSD=X")),
    }
)
