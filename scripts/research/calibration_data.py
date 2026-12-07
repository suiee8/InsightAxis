"""Import only daily archives authorized by the four-asset protocol."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

BASE = "https://data.binance.vision/data"
ROOT = Path("data/four-asset-calibration")
CRYPTO_START = date(2018, 1, 1)
CRYPTO_END = date(2025, 3, 1)
METALS_START = date(2026, 11, 1)
METALS_END = date(2026, 12, 7)
MARKETS = {
    "BTCUSDT": ("spot", CRYPTO_START, CRYPTO_END),
    "ETHUSDT": ("spot", CRYPTO_START, CRYPTO_END),
    "XAUUSDT": ("futures/um", METALS_START, METALS_END),
    "XAGUSDT": ("futures/um", METALS_START, METALS_END),
}


def digest(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def get(url: str) -> bytes:
    for attempt in range(3):
        try:
            with urlopen(
                Request(url, headers={"User-Agent": "InsightAxis research"}), timeout=25
            ) as response:
                if response.geturl() != url:
                    raise ValueError("Unexpected archive redirect")
                return response.read()
        except HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            if attempt == 2:
                raise
        except (TimeoutError, URLError):
            if attempt == 2:
                raise
        time.sleep(1 + attempt)
    raise AssertionError("unreachable")


def archive(market: str, group: str, cadence: str, period: str) -> tuple[dict, list]:
    name = f"{market}-1d-{period}.zip"
    url = f"{BASE}/{group}/{cadence}/klines/{market}/1d/{name}"
    local = ROOT / "receipts" / group / name
    local.parent.mkdir(parents=True, exist_ok=True)
    checksum_file = local.with_suffix(".zip.CHECKSUM")
    if local.is_file() and checksum_file.is_file():
        payload, checksum = local.read_bytes(), checksum_file.read_bytes()
    else:
        checksum = get(f"{url}.CHECKSUM")
        payload = get(url)
    expected = checksum.decode("ascii").split()
    if (
        len(expected) != 2
        or expected[1].lstrip("*") != name
        or expected[0].lower() != digest(payload)
    ):
        raise ValueError(f"Checksum mismatch for {name}")
    local.write_bytes(payload)
    checksum_file.write_bytes(checksum)
    with ZipFile(io.BytesIO(payload)) as zipped:
        names = zipped.namelist()
        if names != [name.removesuffix(".zip") + ".csv"]:
            raise ValueError(f"Unexpected archive file list for {name}")
        stream = io.StringIO(zipped.read(names[0]).decode("utf-8-sig"))
        reader = csv.reader(stream)
        rows = []
        for i, row in enumerate(reader):
            if i == 0 and row[0].strip().lower() in {"open_time", "opentime"}:
                continue
            raw = int(row[0])
            timestamp = raw // 1000 if raw >= 10**14 else raw
            o, h, low, close, vol = (float(v) for v in row[1:6])
            taker_buy = float(row[9])
            if (
                not 0 <= taker_buy <= vol + 1e-8
                or timestamp % 86_400_000
                or not all(math.isfinite(v) for v in (o, h, low, close, vol))
                or not 0 < low <= min(o, close) <= max(o, close) <= h
                or vol < 0
            ):
                raise ValueError(f"Invalid daily candle in {name}")
            rows.append([timestamp, o, h, low, close, vol, taker_buy])
    if not rows:
        raise ValueError(f"Empty archive for {name}")
    return {"source": url, "sha256": expected[0].lower(), "count": len(rows)}, rows


def periods(start: date, stop: date):
    day = start
    while day < stop:
        next_month = (day.replace(day=28) + timedelta(days=4)).replace(day=1)
        if day.day == 1 and next_month <= stop:
            yield "monthly", day.strftime("%Y-%m")
            day = next_month
        else:
            yield "daily", day.isoformat()
            day += timedelta(days=1)


def milliseconds(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp()) * 1000


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    inventory = {}
    with ThreadPoolExecutor(max_workers=10) as executor:
        tasks = {
            name: [
                executor.submit(archive, name, group, cadence, period)
                for cadence, period in periods(start, end)
            ]
            for name, (group, start, end) in MARKETS.items()
        }
        for name, (_, start, end) in MARKETS.items():
            receipts, rows, rejected = [], [], []
            for task in tasks[name]:
                try:
                    receipt, observations = task.result()
                    receipts.append(receipt)
                    rows.extend(observations)
                except (
                    ValueError,
                    HTTPError,
                    URLError,
                    TimeoutError,
                    OSError,
                ) as error:
                    rejected.append(str(error))
            rows.sort(key=lambda row: row[0])
            verified = not rejected and [row[0] for row in rows] == list(
                range(milliseconds(start), milliseconds(end), 86_400_000)
            )
            info = {
                "market": name,
                "start": str(start),
                "end_exclusive": str(end),
                "verified": verified,
                "bars": len(rows),
                "receipts": receipts,
                "rejected": rejected,
            }
            print(name, len(rows), "verified" if verified else "incomplete", flush=True)
            if verified:
                data = (json.dumps(rows, separators=(",", ":")) + "\n").encode()
                (ROOT / f"{name}.json").write_bytes(data)
                info["normalized_sha256"] = digest(data)
            inventory[name] = info
    (ROOT / "inventory.json").write_text(
        json.dumps(inventory, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
