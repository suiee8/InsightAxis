"""Reference OTC session only. The Binance perp can still trade during these breaks."""
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

CALENDAR = "dukascopy-us-holiday-2026-12-12-v1"
HOLIDAYS = {date(2026, 11, 11), date(2026, 11, 26)}
NY = ZoneInfo("America/New_York")


def underlying_off_hours(symbol: str, timestamp_ms: int) -> bool | None:
    if symbol not in ("XAU/USDT:USDT", "XAG/USDT:USDT"):
        return None
    utc = datetime.fromtimestamp(timestamp_ms / 1000, UTC)
    if not date(2026, 11, 1) <= utc.date() <= date(2026, 12, 12):
        return None
    local = utc.astimezone(NY)
    weekday = local.weekday()
    return (weekday == 5 or (weekday == 6 and local.hour < 18)
            or (weekday == 4 and local.hour >= 17) or local.hour == 17
            or (local.date() in HOLIDAYS and 13 <= local.hour < 17))
