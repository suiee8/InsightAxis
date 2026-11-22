"""Display names for common crypto assets (exchange market lists only carry ticker codes)."""

_NAMES = {
    "BTC": "Bitcoin",
    "ETH": "Ether",
    "SOL": "Solana",
    "BNB": "BNB",
    "XRP": "XRP",
    "DOGE": "Dogecoin",
    "ADA": "Cardano",
    "TRX": "TRON",
    "AVAX": "Avalanche",
    "LINK": "Chainlink",
    "DOT": "Polkadot",
    "TON": "Toncoin",
    "LTC": "Litecoin",
    "BCH": "Bitcoin Cash",
    "SHIB": "Shiba Inu",
    "UNI": "Uniswap",
    "NEAR": "NEAR Protocol",
    "APT": "Aptos",
    "ARB": "Arbitrum",
    "OP": "Optimism",
    "SUI": "Sui",
    "ATOM": "Cosmos",
    "XLM": "Stellar",
    "FIL": "Filecoin",
    "ETC": "Ethereum Classic",
    "PEPE": "Pepe",
    "INJ": "Injective",
    "AAVE": "Aave",
    "HBAR": "Hedera",
    "ICP": "Internet Computer",
    "USDT": "Tether",
    "USDC": "USD Coin",
}


def crypto_name(code: str) -> str:
    return _NAMES.get(code.upper(), code.upper())


#: Tickers of widely traded crypto assets. A query that matches one of these is read as a ticker,
#: never as an English word (e.g. "sol", "op", "near", "link").
KNOWN_CRYPTO: frozenset[str] = frozenset(_NAMES)
