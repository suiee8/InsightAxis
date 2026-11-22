from .base import (
    AssetClass,
    Instrument,
    Provider,
    ProviderError,
    ProviderStatus,
    Quote,
    Transport,
    UnknownSymbol,
    UnsupportedTimeframe,
    UpstreamRateLimited,
    UpstreamUnavailable,
    now_ms,
)


def build_providers(venues: list[str], *, timeout_ms: int) -> dict[str, Provider]:
    """Instantiate the enabled providers. Imports are lazy so disabled providers cost nothing."""
    out: dict[str, Provider] = {}
    for v in venues:
        if v == "yahoo":
            from .yahoo import YahooProvider

            out[v] = YahooProvider()
        else:
            from .ccxt_provider import CcxtProvider

            out[v] = CcxtProvider(v, timeout_ms=timeout_ms)
    return out


__all__ = [
    "AssetClass",
    "Instrument",
    "Provider",
    "ProviderError",
    "ProviderStatus",
    "Quote",
    "Transport",
    "UnknownSymbol",
    "UnsupportedTimeframe",
    "UpstreamRateLimited",
    "UpstreamUnavailable",
    "build_providers",
    "now_ms",
]
