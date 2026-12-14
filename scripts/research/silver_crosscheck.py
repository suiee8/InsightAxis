"""Compare quarantined native silver bars with dated Binance aggregate trade receipts."""

import json
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

from blocker_audit import END, INTERVALS, OUT, candles, digest, epoch_ms, get, matches


def roll(records, start, step):
    if not records or len(records) >= 1000:
        raise ValueError("Empty or possibly paginated trade response")
    last = None
    for row in records:
        if (
            not start <= row["T"] < start + step
            or not float(row["q"]) > 0
            or not float(row["p"]) > 0
        ):
            raise ValueError("Invalid trade")
        if last and (row["T"] < last["T"] or row["a"] != last["a"] + 1):
            raise ValueError("Discontinuous trade tape")
        last = row
    prices = [float(r["p"]) for r in records]
    return (
        start,
        prices[0],
        max(prices),
        min(prices),
        prices[-1],
        sum(float(r["q"]) for r in records),
        sum(float(r["q"]) for r in records if not r["m"]),
    )


def main():
    source = Path("docs/blocker-audit.json").read_bytes()
    audit = json.loads(source)["silver"]
    log = []
    results = []
    OUT.mkdir(exist_ok=True, parents=True)
    for tf in ("3m", "5m"):
        step = INTERVALS[tf]
        bars = {
            b[0]: b for b in candles("XAGUSDT", tf, END, END + timedelta(days=1), log)
        }
        for conflict in audit["differences"][tf]["conflicts"]:
            t = conflict["t"]
            if t not in bars or not epoch_ms(END) <= t < epoch_ms(END) + 86400000:
                raise ValueError("Unregistered recovery scope")
            url = f"https://fapi.binance.com/fapi/v1/aggTrades?symbol=XAGUSDT&startTime={t}&endTime={t + step - 1}&limit=1000"
            path = OUT / f"XAGUSDT-agg-{tf}-{t}.json"
            raw = get(url)
            path.write_bytes(raw)
            records = json.loads(raw)
            row = {
                "tf": tf,
                "t": t,
                "url": url,
                "sha256": digest(raw),
                "n": len(records),
            }
            try:
                row["native_match"] = matches([roll(records, t, step)], [bars[t]])
            except ValueError as exc:
                row["error"] = str(exc)
            results.append(row)
            time.sleep(0.45)
    report = {
        "observed": datetime.now(UTC).isoformat(),
        "parent": digest(source),
        "native": log,
        "results": results,
    }
    Path("docs/silver-crosscheck.json").write_bytes(
        (json.dumps(report, indent=2, sort_keys=True) + "\n").encode()
    )


if __name__ == "__main__":
    main()
