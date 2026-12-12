"""Compare event times and rates with Binance's bounded public funding endpoint."""
import argparse
import json
import math
from datetime import UTC, date, datetime
from urllib.error import URLError

from calibration_data import digest, get
from perp_archive import SYMBOLS, epoch_ms, location, plan, validated
from perp_coverage import read


def reconcile(p):
    receipt = validated(p)
    if receipt["status"] != "verified":
        return
    folder = location(p)
    start, end = epoch_ms(p.start), epoch_ms(p.end)
    url = (f"https://fapi.binance.com/fapi/v1/fundingRate?symbol={p.symbol}"
           f"&startTime={start}&endTime={end - 1}&limit=1000")
    target = folder / "marks.json"
    if target.exists():
        return
    try:
        raw = get(url)
        events = json.loads(raw)
        archive = read(p, receipt)
        if len(events) != len(archive):
            status = "count_mismatch"
        elif any(row["symbol"] != p.symbol or not start <= row["fundingTime"] < end
                 or abs(row["fundingTime"] - ts) > 60_000 or float(row["fundingRate"]) != rate
                 for row, (ts, rate) in zip(events, archive.select("ts", "rate").rows(), strict=True)):
            status = "event_mismatch"
        elif any(not math.isfinite(float(e.get("markPrice") or 0)) or float(e.get("markPrice") or 0) <= 0
                 for e in events):
            status = "missing_marks"
        else:
            status = "comparable"
        tmp = folder / "marks.tmp"
        tmp.write_text(json.dumps(dict(url=url, archive=receipt["source_sha256"], sha256=digest(raw),
                                       raw=raw.decode(), status=status, retrieved=datetime.now(UTC).isoformat())))
        tmp.replace(target)
    except (TimeoutError, URLError, ValueError, KeyError):
        print(p.key, "unavailable", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--until", type=date.fromisoformat, required=True)
    args = parser.parse_args()
    for symbol in SYMBOLS:
        for partition in plan(symbol, args.until, "fundingRate"):
            reconcile(partition)
