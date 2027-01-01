"""Dashboard-independent, restartable USD-M observations. No orders or trial writes."""

import json
import os
import shutil
import sqlite3
import sys
import time
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError

from insightaxis_api.ledger.automation import (
    MINUTES,
    SYMBOLS,
    atomic,
    now,
    paused,
    put,
    read,
    sha,
    snapshot,
)
from phase28_archive import KINDS, enrich
from phase28_data import (
    DAY,
    HOST,
    OLD,
    ROOT,
    START,
    candles,
    fetch,
    inputs,
    request,
    save_day,
)

LIMIT = 512 * 1024**2


@contextmanager
def lock(folder, job):
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / (job + ".lock")).open("a+b") as file:
        file.seek(0)
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def heartbeat(job, previous, error=None):
    stamp = now()
    last = previous.get("ok")
    failures = previous.get("failures", 0) + 1 if error else 0
    since = (
        previous.get("since", stamp)
        if last and stamp - last < 1800000 and not error
        else stamp
    )
    return {
        "job": job,
        "attempt": stamp,
        "since": since,
        "ok": last if error else stamp,
        "failures": failures,
        "error": error,
        "retry": stamp + min(1800000, 60000 * 2 ** min(failures, 5)) if error else None,
    }


def pulse():
    # No label acquisition here. Quote context can never recreate a missed decision.
    stamp = now()
    previous = read(ROOT / "pulse.json", {}).get("context", {})
    errors = []
    for s in SYMBOLS:
        if paused(ROOT):
            break
        for tf, m in MINUTES.items():
            key = s + "/" + tf
            step = m * 60000
            end = (stamp - 3000) // step * step
            if previous.get(key, {}).get("closeAt") == end:
                continue
            try:
                log = []
                raw = request(s, "klines", tf, end - step, end, log)
                b = candles(raw, end - step, end, tf)[0]
                previous[key] = {
                    "closeAt": end,
                    "close": b[4],
                    "volume": b[5],
                    "buy": b[6],
                    "source": log[0][1],
                }
            except (OSError, ValueError, IndexError, KeyError, TypeError) as exc:
                errors.append(key + " " + type(exc).__name__)
                if isinstance(exc, HTTPError) and exc.code in (418, 429):
                    raise
    return {"context": previous, "problems": errors}


def storage():
    used = sum(
        p.stat().st_size for d in (ROOT, OLD) for p in d.rglob("*") if p.is_file()
    )
    free = shutil.disk_usage(ROOT).free
    if used > LIMIT - 8 * 1024**2 or free < 256 * 1024**2:
        raise ValueError("Storage reserve reached")
    return {"bytes": used, "limit": LIMIT, "free": free}


def backup(today):
    folder = ROOT / "backups"
    folder.mkdir(exist_ok=True)
    db = OLD / "forward.sqlite"
    path = folder / f"{today}.sqlite"
    if not path.exists() and db.exists():
        if db.stat().st_size > min(
            64 * 1024**2, LIMIT - storage()["bytes"] - 8 * 1024**2
        ):
            raise ValueError("Backup reserve reached")
        tmp = path.with_suffix(".partial")
        with (
            closing(
                sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)
            ) as src,
            closing(sqlite3.connect(tmp)) as dest,
        ):
            src.backup(dest)
            if dest.execute("pragma quick_check").fetchone() != ("ok",):
                raise ValueError("Backup failed")
        tmp.replace(path)
        for old in sorted(folder.glob("????-??-??.sqlite"))[:-3]:
            old.unlink()
    metadata = folder / f"{today}.json"
    if not metadata.exists():
        files = [
            OLD / "last-collection.json",
            OLD / "progress.json",
            ROOT / "forward.json",
            ROOT / "current.json",
            ROOT / "history.json",
        ]
        put(metadata, {f.name: json.loads(f.read_bytes()) for f in files if f.exists()})
        for expired in sorted(folder.glob("????-??-??.json"))[:-3]:
            expired.unlink()


def reconcile(today, info):
    # Retry only exact verified historical windows. Never infer a mark from another series.
    if info.get("fundingDay") == str(today):
        return
    probes = read(ROOT / "funding.json", {})
    if not probes or probes.get("day") != str(today):
        path = Path("docs/interval-funding-checks.json")
        if (
            sha(path.read_bytes())
            != "f43838b90fcfbdb17e496be6c07e43ef7917ecb4f16a26640ae049aa3227ef87"
        ):
            raise ValueError("Unregistered funding probes")
        original = json.loads(path.read_bytes())["probes"]
        rows = []
        for p in original:
            symbol, lo, hi = p["symbol"], p["start"], p["end"]
            if (
                symbol not in SYMBOLS[:2]
                or not 1672531200000 <= lo < hi <= 1740787200000
            ):
                raise ValueError("Invalid funding window")
            url = f"{HOST}fapi/v1/fundingRate?symbol={symbol}&limit=1000&startTime={lo}&endTime={hi - 1}"
            raw = fetch(url)
            events = json.loads(raw)
            if len(events) != p["count"] or any(
                x["symbol"] != symbol or not lo <= x["fundingTime"] < hi for x in events
            ):
                raise ValueError("Funding response drift")
            key = sha(raw)
            if key != p["receipt"]:
                atomic(ROOT / "review" / (key + ".json"), raw)
            rows.append(
                {
                    "symbol": symbol,
                    "lo": lo,
                    "hi": hi,
                    "n": len(events),
                    "sha": key,
                    "changed": key != p["receipt"],
                    "marks": sum(
                        0 < float(x.get("markPrice") or 0) < float("inf")
                        for x in events
                    ),
                }
            )
        put(ROOT / "funding.json", {"day": str(today), "probes": rows})
    info["fundingDay"] = str(today)


def hourly(info):
    from forward_health import inspect

    health = inspect()
    put(ROOT / "forward.json", health)
    marks = {}
    for s in SYMBOLS:
        row = {}
        for api in ("premiumIndex", "openInterest", "ticker/bookTicker"):
            raw = fetch(f"{HOST}fapi/v1/{api}?symbol={s}")
            x = json.loads(raw)
            if x["symbol"] != s:
                raise ValueError("Market mismatch")
            row[api] = {"data": x, "sha": sha(raw)}
        marks[s] = row
    put(ROOT / "hourly.json", {"observed": now(), "symbols": marks})
    info["hourly"] = now()


def summary(doc, receipt, status, today):
    last = read(ROOT / "history.json", [])
    sample = {
        "at": doc["published"],
        "cutoff": doc["cutoff"],
        "version": receipt,
        "n": sum(side["n"] for w in doc["metrics"].values() for side in w.values()),
        "rates": {
            key: [row["sides"][side]["p"] for side in ("long", "short")]
            for key, row in doc["cells"].items()
        },
    }
    prior = next(
        (x for x in reversed(last) if x["version"] != receipt and "rates" in x), None
    )
    sample["drift"] = (
        max(
            abs(p - prior["rates"][key][i])
            for key, v in sample["rates"].items()
            for i, p in enumerate(v)
        )
        if prior
        else None
    )
    if last and last[-1]["version"] == receipt and "rates" not in last[-1]:
        last.pop()
    if not last or last[-1]["version"] != receipt:
        last.append(sample)
        put(ROOT / "history.json", last[-120:])
    for period, tag in (
        ("week", today.strftime("%G-W%V")),
        ("month", today.strftime("%Y-%m")),
    ):
        report = {
            "period": tag,
            "scope": "Cumulative through exclusive cutoff",
            "sample": sample,
            "prior": last[-2] if len(last) > 1 else None,
            "coverage": doc["coverage"],
            "metrics": doc["metrics"],
            "publishedScores": doc.get("publishedScores", {}),
            "forward": read(ROOT / "forward.json", {}),
            "problems": status.get("problems", []),
        }
        put(ROOT / "reports" / f"{period}-{tag}.json", report)
        status[period] = tag


def batch():
    today = datetime.now(UTC).date()
    status = read(ROOT / "batch.json", {})
    force = read(ROOT / "request.json", {}).get("requested", 0) > status.get(
        "handled", 0
    )
    status.update(storage=storage(), problems=[])
    start = time.monotonic()
    missing = []
    # Oldest incomplete day first. Never edit registered receipts.
    for i in range((today - START).days):
        day = START + DAY * i
        for s in SYMBOLS:
            path = ROOT / "daily" / s / f"{day}.json.receipt"
            if not path.exists():
                missing.append((s, day))
    status["backlog"] = len(missing)
    for s, day in missing[:4]:
        if paused(ROOT):
            return status
        if day > START and not (OLD / f"{s}-{day}.json").exists():
            status["problems"].append(f"{s} {day} waiting for registered receipts")
            continue
        save_day(inputs(s, day))
        status["backlog"] -= 1
    if paused(ROOT):
        return status
    if now() - status.get("hourly", 0) >= 3600000 or force:
        try:
            hourly(status)
        except (OSError, ValueError, sqlite3.Error) as exc:
            status["problems"].append("Hourly check " + type(exc).__name__)
    snap = snapshot(ROOT, now())
    if not status["backlog"] and (
        force
        or status.get("day") != str(today)
        or not snap
        or snap[2] != "current"
        or status.get("publishedContext") != status.get("context", {})
    ):
        from phase28_learning import build, publish

        doc = build(today)
        receipt = publish(ROOT, doc)
        summary(doc, receipt, status, today)
        status.update(day=str(today), handled=now(), version=receipt)
        status["publishedContext"] = dict(status.get("context", {}))
    if (
        status.get("backupDay") != str(today)
        or not (ROOT / "backups" / f"{today}.json").exists()
    ):
        backup(today)
        status["backupDay"] = str(today)
    # Keep diagnostics outside the evidence and model publication paths.
    if not status["backlog"] and (
        status.get("researchDay") != str(today)
        or not (ROOT / "research-checks.json").is_file()
    ):
        try:
            from research_checks import daily

            daily(ROOT, today)
            status["researchDay"] = str(today)
        except Exception as exc:
            # An unavailable backup or failed fit must not block live observation.
            status["problems"].append("Research checks " + type(exc).__name__)
    # A hard failure in optional enrichment must not suppress a verified learning update.
    put(ROOT / "batch.json", status)
    if (
        status.get("fundingDay") != str(today)
        and now() - status.get("fundingAttempt", 0) > 3600000
    ):
        status["fundingAttempt"] = now()
        try:
            reconcile(today, status)
        except (OSError, ValueError) as exc:
            status["problems"].append("Historical funding " + type(exc).__name__)
    context = {k: 0 for k in KINDS}
    retry = status.get("retryContext", {})
    jobs = 0
    for i in range((today - START).days):
        day = START + DAY * i
        for s in SYMBOLS:
            for k in KINDS:
                name = f"{s}/{day}/{k}"
                path = ROOT / "context" / s / f"{day}-{k}.json"
                if path.exists() and name not in retry:
                    context[k] += 1
                    continue
                if (
                    retry.get(name, 0) > now()
                    or jobs >= 4
                    or time.monotonic() - start > 150
                    or paused(ROOT)
                ):
                    continue
                jobs += 1
                try:
                    record = enrich(s, day, k)
                    if record["source"] == "archive":
                        retry.pop(name, None)
                        context[k] += 1
                    else:
                        retry[name] = now() + 86400000
                except (OSError, ValueError, KeyError) as exc:
                    retry[name] = now() + 3600000
                    status["problems"].append(name + " " + type(exc).__name__)
                    if isinstance(exc, HTTPError) and exc.code in (429, 418):
                        status.update(context=context, retryContext=retry)
                        return status
    status.update(context=context, retryContext=retry)
    return status


def main(job):
    if job not in ("pulse", "batch"):
        raise ValueError("Unknown job")
    for name in (
        "OPENBLAS_NUM_THREADS",
        "MKL_NUM_THREADS",
        "OMP_NUM_THREADS",
        "POLARS_MAX_THREADS",
    ):
        os.environ[name] = "1"
    with lock(ROOT, job):
        path = ROOT / (job + "-health.json")
        previous = read(path, {})
        if paused(ROOT) or (previous.get("retry") or 0) > now():
            return
        try:
            data = pulse() if job == "pulse" else batch()
            put(ROOT / (job + ".json"), data)
            if job == "pulse" and data["problems"]:
                # Preserve partial context and surface degraded coverage. Retry
                # on the next normal tick, without delaying healthy markets.
                reason = f"{len(data['problems'])} market updates unavailable"
                health = heartbeat(job, previous, reason)
                health["retry"] = None
                put(path, health)
            else:
                put(path, heartbeat(job, previous))
        except Exception as exc:
            reason = type(exc).__name__ + (
                " " + str(exc)[:100] if isinstance(exc, ValueError) else ""
            )
            put(path, heartbeat(job, previous, reason))
            raise


if __name__ == "__main__":
    main(sys.argv[1])
