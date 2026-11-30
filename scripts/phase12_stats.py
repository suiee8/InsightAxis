"""Materialize source-separated UI statistics from saved, receipt-gated results."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sqlite3
import time
from collections import defaultdict
from datetime import date
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import numpy as np

from insightaxis_api.evidence_archive import MARKETS, EvidenceArchive
from insightaxis_api.ledger.enrichment import btc_regime
from insightaxis_api.ledger.overview import summarize_evidence
from insightaxis_api.ledger.replay import cost_r
from insightaxis_api.ledger.risk import DEFAULT_RISK_PCT, FEE_BPS, MAX_RISK_PCT, SLIPPAGE_BPS
from insightaxis_api.ledger.stats import wilson
from insightaxis_api.ledger.temporal_risk import BLOCK_DAYS, temporal_risk
from insightaxis_api.provenance import candles_sha256
from insightaxis_api.timeframes import Timeframe

from phase12_reference import reference_snapshot
from phase12_seed import END, FINGERPRINT, HOLDOUT_START, ROOT, START

HOLDOUT_END = 1767225600000
MINIMUM = 30
DAY = 86_400_000
STORE = ROOT / "data"
OUTPUT = STORE / "phase12" / "stats"
INTERVALS = ("4h", "1d")
FEES = ("1x", "2x", "3x")
GROUPS = ("confidence", "band", "setup", "timeframe", "symbol", "asset", "regime", "model")
A1_DIGEST = "daff0a7b564e4b9a5f0b05dc3cffcaa844fb544f4497ff49222523e44f75ae89"
RISK_MODEL = {"default_pct": DEFAULT_RISK_PCT, "maximum_pct": MAX_RISK_PCT,
              "fee_bps": FEE_BPS, "slippage_bps": SLIPPAGE_BPS, "fingerprint": FINGERPRINT}


def connect(path: Path) -> sqlite3.Connection:
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
    db.row_factory = sqlite3.Row
    return db


def write(path: Path, data: dict) -> None:
    pending = path.with_suffix(".pending")
    pending.write_text(json.dumps(data, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    for attempt in range(5):
        try:
            pending.replace(path)
            return
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.05)


def aggregate(rows: list[dict]) -> dict:
    ordered = sorted(rows, key=lambda row: (row["exit_ts"], row["created_at"]))
    n = len(ordered)
    out = {
        "n": n, "first": min((r["created_at"] for r in ordered), default=None),
        "last": max((r["exit_ts"] for r in ordered), default=None),
    }
    if n < MINIMUM:
        return out
    values = np.array([r["net_r"] for r in ordered], dtype=float)
    rng = np.random.default_rng(104729)
    means = []
    offsets = np.arange(5)
    for _ in range(10):
        starts = rng.integers(0, n, size=(100, math.ceil(n / 5), 1))
        samples = values[((starts + offsets) % n).reshape(100, -1)[:, :n]]
        means.extend(samples.mean(axis=1).tolist())
    wins = int(np.count_nonzero(values > 0))
    costs = [r["cost_r"] for r in ordered if r.get("cost_r") is not None]
    return out | {
        "win_rate": wins / n, "win_ci": wilson(wins, n),
        "mean_r": float(values.mean()), "mean_ci": np.percentile(means, [2.5, 97.5]).tolist(),
        "mean_cost_r": float(np.mean(costs)) if len(costs) == n else None,
    }


def groups(rows: list[dict]) -> dict:
    breakdowns = {}
    for dimension in GROUPS:
        labels: dict[str, list[dict]] = defaultdict(list)
        for row in rows:
            value = (row.get("symbol") or "").split("/")[0] if dimension == "asset" else row.get(dimension)
            labels[str(value or "Unrecorded")].append(row)
        breakdowns[dimension] = [
            {"label": label} | aggregate(items)
            for label, items in sorted(labels.items(), key=lambda item: (-len(item[1]), item[0]))
        ]
    return breakdowns


def replay_metrics(rows: list[dict], first: int, last: int, *, pooled: bool = False) -> dict:
    """Trade-weighted gross, cost and net statistics; pool intervals resample shared calendar days."""
    if len(rows) < MINIMUM:
        return {"n": len(rows)}
    net = np.asarray([row["net_r"] for row in rows])
    cost = np.asarray([row["cost_r"] for row in rows])
    if pooled:
        days = (last - first) // DAY
        index = np.asarray([min((row["exit_ts"] - first) // DAY, days - 1) for row in rows])
        sums = np.bincount(index, weights=net, minlength=days)
        counts = np.bincount(index, minlength=days)
        rng = np.random.default_rng(104729)
        starts = rng.integers(0, days, size=(1000, math.ceil(days / BLOCK_DAYS), 1))
        sampled_days = ((starts + np.arange(BLOCK_DAYS)) % days).reshape(1000, -1)[:, :days]
        sampled_n = counts[sampled_days].sum(axis=1)
        means = sums[sampled_days].sum(axis=1)[sampled_n > 0] / sampled_n[sampled_n > 0]
        interval = np.percentile(means, [2.5, 97.5]).tolist() if len(means) else None
    else:
        interval = aggregate(rows)["mean_ci"]
    return {"n": len(rows), "gross_mean_r": float((net + cost).mean()), "cost_mean_r": float(cost.mean()),
            "net_mean_r": float(net.mean()), "net_mean_ci": interval}


def replay_path(rows: list[dict], first: int) -> list[dict]:
    if len(rows) < MINIMUM:
        return []
    gross = net = peak = 0.0
    points = [{"ts": first, "gross": gross, "net": net, "drawdown": 0, "regime": "unknown"}]
    for row in sorted(rows, key=lambda item: (item["exit_ts"], item["created_at"])):
        net += row["net_r"]
        gross += row["net_r"] + row["cost_r"]
        peak = max(peak, net)
        points.append({"ts": row["exit_ts"], "gross": round(gross, 5), "net": round(net, 5),
                       "drawdown": round(net - peak, 5), "regime": row["regime"]})
    return points


def stored_replays(db: sqlite3.Connection) -> list[dict]:
    query = """
        SELECT * FROM replay_runs WHERE last_ts <= ?
          AND venue='binance' AND timeframe IN ('4h','1d') AND fingerprint=?
          AND fee_bps=10 AND slippage_bps=2
          AND json_extract(summary,'$.archive_verified')=1
          AND json_extract(summary,'$.pre_holdout')=1
          AND json_extract(summary,'$.full_window')=1
          AND json_extract(summary,'$.provenance.resolution_first_ts')=?
          AND json_extract(summary,'$.provenance.resolution_last_ts') < ?
        ORDER BY created_at DESC
    """
    latest: dict[tuple[str, str], dict] = {}
    for candidate in db.execute(query, (END, FINGERPRINT, START, END)):
        key = (candidate["symbol"], candidate["timeframe"])
        if candidate["symbol"] in MARKETS and key not in latest:
            latest[key] = dict(candidate)
    return list(latest.values())


def replay_rows(db: sqlite3.Connection, run: dict, reference) -> list[dict]:
    rows = []
    for position, (blob,) in enumerate(db.execute(
        "SELECT body FROM replay_trades WHERE run_id=? AND created_at>=? AND created_at<? ORDER BY created_at, rowid",
        (run["id"], START, END),
    )):
        row = json.loads(blob)
        if not START <= row["created_at"] <= row["exit_ts"] <= END < HOLDOUT_START:
            raise ValueError(f"Run {run['id']} contains a trade beyond the approved pre-holdout window.")
        rows.append(row | {
            "id": f"{run['id']}-{position}", "symbol": run["symbol"], "timeframe": run["timeframe"],
            "venue": run["venue"], "model": "Engine only", "net_r": row["r"],
            "regime": btc_regime(reference, row["created_at"]),
            "fingerprint": run["fingerprint"], "run_id": run["id"],
        })
    if len(rows) != run["trades"]:
        raise ValueError(f"Run {run['id']} did not contain its recorded number of trades.")
    return rows


def curves(rows: list[dict], first: int | None, last: int | None, decisions: int = 0, reference=None) -> dict:
    return {
        label: summarize_evidence([
            row | {"net_r": row["r_gross"] - multiplier * row["cost_r"]}
            if multiplier > 1 else row for row in rows
        ], first, last, decisions=decisions, reference=reference).model_dump()
        for multiplier, label in enumerate(FEES, 1)
        if multiplier == 1 or reference is not None
    }


def build_replay(db, archive, run, reference) -> dict:
    summary = json.loads(run["summary"])
    provenance = summary["provenance"]
    candles, receipt = archive.read(run["venue"], run["symbol"], Timeframe(run["timeframe"]), None)
    if (receipt != provenance.get("archive_receipt_sha256") or
            candles_sha256(candles) != provenance.get("resolution_candles_sha256")):
        raise ValueError(f"Run {run['id']} no longer matches the gated archive receipt.")
    rows = replay_rows(db, run, reference)
    meta = {
        "id": run["id"], "source": "Replayed", "symbol": run["symbol"], "venue": run["venue"],
        "timeframe": run["timeframe"], "n": len(rows), "first": START, "last": END,
        "updated": run["created_at"], "fingerprint": run["fingerprint"], "provenance": provenance,
    }
    stress = curves(rows, START, END, run["decisions"], reference)
    meta["observed_mean_r"] = stress["1x"]["mean_r"]
    meta["replay_metrics"] = replay_metrics(rows, START, END)
    return {"meta": meta, "trades": rows, "stress": stress,
            "groups": groups(rows), "dated_path": replay_path(rows, START)}


def paper_data(db, now: int) -> tuple[dict, list[dict]]:
    rows = [dict(row) for row in db.execute(
        """SELECT l.*,p.net_r,p.fee_bps,p.slippage_bps FROM paper_positions p
           JOIN ledger l USING (verdict_id) WHERE l.created_at>=? AND (l.exit_ts IS NULL OR l.exit_ts>=?)""",
        (HOLDOUT_END, HOLDOUT_END),
    )]
    for row in rows:
        row.update(id=row["verdict_id"], fingerprint=row["engine_fingerprint"], regime="Unrecorded", bars=row["bars_seen"])
        if row["entry"] is not None and row["stop"] is not None and row["entry"] != row["stop"]:
            row["cost_r"] = cost_r(row["entry"], row["exit_price"] or row["entry"], row["stop"], row["fee_bps"], row["slippage_bps"])
            if row["exit_price"] is not None and row["net_r"] is not None:
                row["r_gross"] = row["net_r"] + row["cost_r"]
    tracked = [dict(row) for row in db.execute(
        "SELECT venue,symbol,timeframe,enabled,started_at,last_bar,checked_at,last_verdict_id FROM paper_watch ORDER BY symbol,timeframe"
    )]
    for watch in tracked:
        tf = Timeframe(watch["timeframe"])
        payload = ["live-paper", watch["venue"], watch["symbol"], watch["timeframe"], watch["last_bar"]]
        expected = hashlib.sha256(json.dumps(payload, separators=(",", ":")).encode()).hexdigest()
        watch["last_processed_bar"] = watch["last_bar"] if watch.pop("last_verdict_id") == expected else None
        watch["next_at"] = (max(now, watch["last_bar"] or now) // tf.ms + 1) * tf.ms if watch["enabled"] else None
    return paper_scope("paper", rows), tracked


def paper_scope(scope_id: str, rows: list[dict], market: tuple | None = None) -> dict:
    resolved = [row for row in rows if row["net_r"] is not None and row["exit_ts"] is not None]
    first = min((row["created_at"] for row in rows), default=None)
    last = max((row["exit_ts"] or row["created_at"] for row in rows), default=None)
    meta = {"id": scope_id, "source": "Live paper", "n": len(resolved), "open": len(rows) - len(resolved),
            "first": first, "last": last, "updated": max((row["checked_at"] or row["created_at"] for row in rows), default=None),
            "fingerprint": ", ".join(sorted({row["fingerprint"] for row in rows if row["fingerprint"]})) or None}
    if market is not None:
        meta.update(zip(("venue", "symbol", "timeframe"), market, strict=True))
    return {"meta": meta, "stress": curves(rows, first, last), "groups": groups(resolved), "trades": rows}


def backtests(db) -> list[dict]:
    query = """SELECT * FROM run_provenance WHERE kind='backtest'
         AND ((json_extract(provenance,'$.last_ts') < ? AND json_extract(provenance,'$.first_ts') <= json_extract(provenance,'$.last_ts'))
           OR (json_extract(provenance,'$.first_ts') >= ? AND json_extract(provenance,'$.last_ts') >= json_extract(provenance,'$.first_ts')))
         ORDER BY created_at DESC"""
    result = []
    for row in db.execute(query, (HOLDOUT_START, HOLDOUT_END)):
        meta = json.loads(row["provenance"])
        inputs = json.loads(row["request"])
        recorded = json.loads(row["result"]) if "result" in row.keys() and row["result"] else {}
        performance = meta.get("shared_performance") or (recorded or {}).get("shared_performance")
        result.append({"id": row["run_id"], "source": "Backtest", "strategy": inputs.get("strategy"),
                       "symbol": inputs.get("symbol"), "venue": inputs.get("venue"), "timeframe": inputs.get("timeframe"),
                       "n": performance.get("trade_count") if performance else None, "first": meta["first_ts"],
                       "last": meta["last_ts"], "updated": row["created_at"], "fingerprint": meta.get("engine_fingerprint"),
                       "provenance": meta, "performance": performance})
    return result


def verdict_activity(db) -> list[dict]:
    rows = db.execute("SELECT * FROM ledger WHERE created_at>=? ORDER BY created_at", (HOLDOUT_END,))
    with connect(STORE / "ai.sqlite") as saved:
        reasons = dict(saved.execute(
            """SELECT id, json_extract(body,'$.summary') FROM verdicts
               WHERE created_at>=? AND bias='no_trade'""", (HOLDOUT_END,),
        ))
    groups: dict[tuple, list[sqlite3.Row]] = defaultdict(list)
    for row in rows:
        key = (row["source"], row["provider_label"], row["model"], row["engine_fingerprint"])
        groups[key].append(row)
    result = []
    for (source, provider, model, fingerprint), data in groups.items():
        absent = [row for row in data if row["bias"] == "no_trade"]
        reason_counts: dict[str, int] = defaultdict(int)
        for row in absent:
            recorded = reasons.get(row["verdict_id"])
            reason_counts[recorded if isinstance(recorded, str) and recorded else "Reason unrecorded"] += 1
        result.append({"source": "Live paper", "population": "Recorded prospective verdicts",
                       "provider": "Engine only" if source == "engine" else provider or "Model unrecorded",
                       "model": model, "fingerprint": fingerprint, "n": len(data),
                       "plans": sum(row["side"] is not None for row in data), "no_trade": len(absent),
                       "first": data[0]["created_at"], "last": data[-1]["created_at"], "reasons": dict(reason_counts)})
    return result


def forward_eligibility(db) -> dict:
    rows = list(db.execute("""SELECT l.*, p.verdict_id IS NOT NULL AS enrolled FROM ledger l
                            LEFT JOIN paper_positions p USING (verdict_id)
                            WHERE l.created_at>=? ORDER BY l.created_at""", (HOLDOUT_END,)))
    counts = dict(eligible=0, no_trade=0, below_4h=0, invalid_plan=0, unsupported=0, enrolled=0)
    for row in rows:
        if row["bias"] == "no_trade":
            counts["no_trade"] += 1
            continue
        try:
            interval = Timeframe(row["timeframe"]).ms
        except ValueError:
            counts["unsupported"] += 1
            continue
        if interval < Timeframe.H4.ms:
            counts["below_4h"] += 1
            continue
        entry, stop, target = row["entry"], row["stop"], row["target1"]
        valid_prices = all(value is not None and math.isfinite(value) and value > 0 for value in (entry, stop, target))
        valid_side = valid_prices and ((row["side"] == "long" and stop < entry < target)
                                      or (row["side"] == "short" and target < entry < stop))
        if not valid_side or not row["engine_fingerprint"]:
            counts["invalid_plan"] += 1
            continue
        counts["eligible"] += 1
        counts["enrolled"] += row["enrolled"]
    return counts | {"meta": {"id": "forward-eligibility", "source": "Live paper", "n": len(rows),
                            "first": rows[0]["created_at"] if rows else None, "last": rows[-1]["created_at"] if rows else None,
                            "fingerprint": ", ".join(sorted({row["engine_fingerprint"] for row in rows if row["engine_fingerprint"]})) or None}}


def pool(snapshots: list[dict]) -> dict:
    output = {}
    for tf in INTERVALS:
        candidates = [scope for scope in snapshots if scope["meta"]["timeframe"] == tf]
        if len(candidates) != len(MARKETS):
            continue
        stress = {}
        for multiple, label in enumerate(FEES, 1):
            returns = np.zeros(((END - START) // DAY, len(candidates)))
            for column, scope in enumerate(candidates):
                for trade in scope["trades"]:
                    day = min((trade["exit_ts"] - START) // DAY, len(returns) - 1)
                    returns[day, column] += trade["r_gross"] - multiple * trade["cost_r"]
            stress[label] = temporal_risk(returns.mean(axis=1), percentage=False,
                                          n=sum(scope["meta"]["n"] for scope in candidates))
        output[tf] = {"id": f"pool-{tf}", "source": "Replayed", "fingerprint": FINGERPRINT, "markets": len(candidates),
                      "n": sum(scope["meta"]["n"] for scope in candidates), "first": START, "last": END,
                      "updated": max(scope["meta"]["updated"] for scope in candidates),
                      "block_days": BLOCK_DAYS, "calendar_blocks": (END - START) // DAY // BLOCK_DAYS,
                      "stress": stress, "replay_metrics": replay_metrics(
                          [row for scope in candidates for row in scope["trades"]], START, END, pooled=True),
                      "assets": len({scope["meta"]["symbol"].split("/")[0] for scope in candidates}),
                      "positive_assets": len({scope["meta"]["symbol"].split("/")[0] for scope in candidates
                                              if scope["meta"]["replay_metrics"].get("net_mean_r", 0) > 0})}
    return output


def benchmark_statistics(report: Path) -> list[dict]:
    raw = report.read_bytes()
    if hashlib.sha256(raw).hexdigest() != A1_DIGEST:
        raise ValueError("The Phase 10 A1 file did not match the published pre-holdout report hash.")
    value = json.loads(raw)
    start, end = date(2024, 5, 17), date(2025, 3, 10)
    rows = []
    for trial in value["trials"]:
        validation = trial["metrics"]["validation"]["base"]
        returns = np.asarray(trial["daily_nominal_returns"]["validation"], dtype=float)
        if (validation["date_start"][:10] != start.isoformat()
                or validation["date_end_exclusive"][:10] != end.isoformat()
                or len(returns) != (end - start).days or not np.isfinite(returns).all()):
            raise ValueError("Unexpected Phase 10 A1 validation coverage.")
        equity = np.r_[1.0, np.cumprod(1 + returns)]
        if not np.isclose(equity[-1] - 1, validation["net_return"], atol=1e-9):
            raise ValueError("The recorded daily returns do not reconcile with the published net return.")
        risk = temporal_risk(returns, percentage=True, n=len(returns))
        rows.append({
            "id": trial["id"], "source": "Benchmark", "fingerprint": trial["fingerprint"],
            "days": len(returns), "n": validation["trades"], "first": int(np.datetime64(start, "ms").astype("int64")),
            "last": int(np.datetime64(end, "ms").astype("int64")), "updated": None,
            "provenance": {"data_sha256": A1_DIGEST, "code_commit": value["meta"]["code_commit"]},
            "net_return": validation["net_return"], "drawdown": validation["max_drawdown"],
            "volatility": float(returns.std(ddof=1) * np.sqrt(365)),
            "sharpe": validation["annualized_sharpe"], "sharpe_95": risk["sharpe_95"],
            "mean_r": validation["mean_r"] if validation["trades"] >= MINIMUM else None,
            "mean_r_95": validation["mean_r_95"] if validation["trades"] >= MINIMUM else None,
            "equity": equity.tolist(),
            "dsr": validation.get("dsr"), "dsr_trials": validation.get("dsr_valid_trials"),
            "pbo": (trial.get("pbo") or {}).get("pbo"), "pbo_splits": (trial.get("pbo") or {}).get("splits"),
            "portfolio_markets": len(MARKETS) if trial["id"] == "B0-1d" else None,
        })
    return rows


def refresh_candles(api: str, coverage: list[dict]) -> None:
    now = int(time.time() * 1000)
    status = []
    for scope in coverage:
        if scope["timeframe"] not in INTERVALS:
            continue
        raw = scope["symbol"]
        symbol = raw[:-4] + "/USDT" + (":USDT" if scope["market"] == "um" else "")
        tf = Timeframe(scope["timeframe"])
        args = {"venue": "binance", "symbol": symbol, "timeframe": tf.value, "limit": 3, "format": "columns",
                "since": max(HOLDOUT_END, now // tf.ms * tf.ms - 3 * tf.ms)}
        row = {"symbol": symbol, "venue": "binance", "interval": tf.value, "last_close": None, "state": "unavailable"}
        try:
            with urlopen(api + "/api/v1/candles?" + urlencode(args), timeout=8) as response:
                result = json.load(response)
            data = result["columns"]
            latest = max((ts + tf.ms for ts, closed in zip(data["ts"], data["is_closed"], strict=True)
                          if closed and ts >= HOLDOUT_END and ts + tf.ms <= now), default=None)
            row.update(last_close=latest, state="fresh" if latest and now - latest < tf.ms * 2 and not result.get("stale") else "stale")
        except (OSError, ValueError, KeyError, TypeError):
            pass
        status.append(row)
    write(OUTPUT / "freshness.json", {"source": "Exchange candles", "checked_at": now, "rows": status})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--refresh-api", choices=["http://127.0.0.1:8012"])
    parser.add_argument("--benchmark-report", type=Path)
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    archive = EvidenceArchive(args.archive, date(2025, 3, 1))
    benchmarks = benchmark_statistics(args.benchmark_report) if args.benchmark_report else []
    coverage = [
        row | {"first": row["first"].isoformat(), "end": row["end"].isoformat()}
        for row in archive.inventory()
    ]
    reference, _ = archive.read("binance", "BTC/USDT", Timeframe.D1, None)
    cached: dict[str, dict] = {}
    pooled_ids: set[str] | None = None
    pools: dict = {}
    combined: dict = {}
    last_refresh = -float("inf")
    while True:
        now = int(time.time() * 1000)
        with connect(STORE / "ledger.sqlite") as db:
            ready = stored_replays(db)
            for run in ready:
                if run["id"] not in cached:
                    snapshot = build_replay(db, archive, run, reference)
                    write(OUTPUT / f'{run["id"]}.json', snapshot)
                    cached[run["id"]] = snapshot
                    print(f'{run["symbol"]} {run["timeframe"]}: {snapshot["meta"]["n"]} replay rows indexed', flush=True)
            snapshots = [cached[run["id"]] for run in ready]
            ids = {run["id"] for run in ready}
            if ids != pooled_ids:
                pools = pool(snapshots)
                combined = groups([trade for snapshot in snapshots for trade in snapshot["trades"]])
                pooled_ids = ids
            paper, tracked = paper_data(db, now)
            tracked_since = {(watch["venue"], watch["symbol"], watch["timeframe"]): watch["started_at"]
                             for watch in tracked if watch["enabled"]}
            active_paper_rows = [
                row for row in paper["trades"]
                if (key := (row["venue"], row["symbol"], row["timeframe"])) in tracked_since
                and row["created_at"] >= tracked_since[key]
            ]
            write(OUTPUT / "paper.json", paper)
            paper_markets: dict[tuple, list[dict]] = defaultdict(list)
            for row in paper["trades"]:
                paper_markets[(row["venue"], row["symbol"], row["timeframe"])].append(row)
            paper_scopes = []
            for key, rows in paper_markets.items():
                scope_id = "p-" + hashlib.sha256("|".join(key).encode()).hexdigest()[:16]
                snapshot = paper_scope(scope_id, rows, key)
                write(OUTPUT / f"{scope_id}.json", snapshot)
                paper_scopes.append(snapshot["meta"])
            write(OUTPUT / "index.json", {
                "contract": 1, "updated": now, "paper": paper["meta"], "replays": [scope["meta"] for scope in snapshots],
                "backtests": backtests(db), "activity": verdict_activity(db), "forward_eligibility": forward_eligibility(db),
                "coverage": coverage, "pools": pools, "watches": tracked, "minimum": MINIMUM,
                "paper_scopes": paper_scopes, "replay_groups": combined,
                "benchmarks": benchmarks, "watched_paper": paper_scope("watched-paper", active_paper_rows)["meta"],
            })
        if args.refresh_api and time.monotonic() - last_refresh >= 240:
            refresh_candles(args.refresh_api, coverage)
            write(OUTPUT / "reference.json", reference_snapshot(
                args.refresh_api, sorted(MARKETS), HOLDOUT_END, int(time.time() * 1000), RISK_MODEL))
            last_refresh = time.monotonic()
        if not args.watch:
            break
        time.sleep(12)


if __name__ == "__main__":
    main()
