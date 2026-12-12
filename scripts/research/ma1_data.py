"""M-A1 development only. Never modify the frozen Phase 23 importer."""

import importlib.util
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import perp_archive as old
from perp_archive import Partition, SYMBOLS, TF, month_after, DAY, BUDGET, epoch_ms

ROOT = old.ROOT.parent / "phase24"
END = date(2026, 12, 12)
EXTRA = ("markPriceKlines", "indexPriceKlines")
spec = importlib.util.spec_from_file_location("ma1_private_importer", old.__file__)
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
a.ROOT = ROOT


def first(symbol):
    return date(2019, 9, 1) if symbol in SYMBOLS[:2] else date(2026, 1, 1)


def allow(p):
    if (
        p.market != "um"
        or p.symbol not in SYMBOLS
        or p.key in old.A1_EXCLUDED_ARCHIVE_KEYS
        or not first(p.symbol) <= p.start < p.end <= END
    ):
        raise ValueError("outside M-A1")
    month = p.start.day == 1 and month_after(p.start) == p.end
    day = p.end == p.start + DAY
    if not (
        (month or day)
        and (
            (p.dataset == "klines" and p.interval in TF)
            or (p.dataset in EXTRA and p.interval == "5m")
            or (p.dataset == "metrics" and day and p.interval == "none")
            or (p.dataset == "fundingRate" and month and p.interval == "none")
        )
    ):
        raise ValueError("invalid partition")


def source(p):
    allow(p)
    if p.dataset in EXTRA:
        cadence = "monthly" if p.end != p.start + DAY else "daily"
        stamp = str(p.start)[:7] if cadence == "monthly" else str(p.start)
        return f"{old.SOURCE}futures/um/{cadence}/{p.dataset}/{p.symbol}/5m/{p.symbol}-5m-{stamp}.zip"
    if p.dataset == "klines" and p.end == p.start + DAY:
        return f"{old.SOURCE}futures/um/daily/klines/{p.symbol}/{p.interval}/{p.symbol}-{p.interval}-{p.start}.zip"
    return p.url


a.allow = allow
a.source = source


def parts(symbol, kind):
    start = first(symbol)
    while start < END:
        monthly = kind != "metrics" and start.day == 1 and month_after(start) <= END
        end = month_after(start) if monthly else start + DAY
        if monthly or kind != "fundingRate":
            yield Partition(
                symbol,
                "um",
                "klines" if kind in TF else kind,
                kind if kind in TF else "5m" if kind in EXTRA else "none",
                start,
                end,
            )
        start = end


def owner(p):
    allow(p)
    if p.dataset not in EXTRA and (p.end <= old.DENY[0] or p.start >= old.DENY[1]):
        return old
    return a


def used_bytes():
    return sum(
        f.stat().st_size
        for d in (ROOT, old.ROOT, ROOT.parent / "archives")
        for f in d.rglob("*")
        if f.is_file()
    )


def run():
    used = used_bytes()
    with ThreadPoolExecutor(8) as pool:
        for kind in (*TF, "fundingRate", *EXTRA, "metrics"):
            tasks = [p for s in SYMBOLS for p in parts(s, kind) if owner(p) == a]
            for i in range(0, len(tasks), 24):
                batch = tasks[i : i + 24]
                for p, payload in zip(
                    batch, pool.map(a.fetch_pair, batch), strict=True
                ):
                    if used + 8 * 1024**2 > BUDGET:
                        raise OverflowError("archive budget")
                    if kind in EXTRA:
                        from ma1_reference import save_reference

                        used += save_reference(p, payload)
                    else:
                        used += a.save(p, payload, BUDGET - used)
                print(kind, i + len(batch), len(tasks), used, flush=True)


if __name__ == "__main__":
    run()
