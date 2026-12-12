"""Timing, isolation and causal folds for new paper studies."""

import sqlite3
from itertools import pairwise

import orjson

from insightaxis_api.ledger.quant_scoring import FOLD_MINIMUMS, choose_folds, fit_ready
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.ledger.shadow_policy import ADMISSION_MS
from insightaxis_api.timeframes import Timeframe

CLOSE = 1_796_947_200_000  # UTC midnight, all four studies coincide.
ENGINE = "a" * 16
SYMBOL = "BTC/USDT"


def capture(bar):
    return {"as_of": bar, "first_at": bar, "packet_hash": "a" * 64, "confidence": 0.5,
            "volatility": 0.5, "trend": 0, "market_return": 0, "volume_ratio": 1,
            "context": {}, "champion": None, "candidates": []}


def test_all_intervals_claim_once_and_resume(tmp_path):
    path = tmp_path / "paper.sqlite"
    store = QuantStudies(path)
    assert store.claim(ENGINE, CLOSE + 1_000) is None
    now = CLOSE + 20_000
    observed = set()
    for _ in range(16):
        job = store.claim(ENGINE, now)
        assert job and job["close_at"] == CLOSE
        timeframe = Timeframe(job["timeframe"])
        bar = CLOSE - timeframe.ms
        assert (timeframe, job["symbol"]) not in observed
        assert QuantStudies(path).claim(ENGINE, now) is None
        assert store.finish(job["lease"], capture(bar), now)
        assert not store.finish(job["lease"], capture(bar), now)
        observed.add((timeframe, job["symbol"]))
        assert store.assessment(job["symbol"], timeframe, bar)["captured_at"] == now
    assert store.claim(ENGINE, now) is None
    assert len(store.summary()) == 16
    assert store.due(CLOSE + 48 * Timeframe.M15.ms) == []
    due = store.due(CLOSE + 50 * Timeframe.M15.ms)
    assert len(due) == 4
    assert all(row["timeframe"] == "15m" for row in due)


def test_failures_retry_and_late_capture_is_retained(tmp_path):
    store = QuantStudies(tmp_path / "paper.sqlite")
    now = CLOSE + ADMISSION_MS - 10_000
    source = store.claim(ENGINE, now)
    assert source and source["timeframe"] == "1d"
    assert not store.finish(source["lease"], capture(CLOSE), now)
    assert not store.finish(source["lease"], capture(CLOSE - Timeframe.D1.ms), now)
    next_job = store.claim(ENGINE, now)
    assert next_job and next_job["symbol"] != source["symbol"]
    assert store.finish(next_job["lease"], capture(CLOSE - Timeframe.D1.ms), CLOSE + ADMISSION_MS + 1)
    assert store.claim(ENGINE, CLOSE + ADMISSION_MS + 1) is None
    recorded = store.assessment(next_job["symbol"], Timeframe.D1, CLOSE - Timeframe.D1.ms)
    assert recorded["captured_at"] > CLOSE + ADMISSION_MS
    assert recorded["status"] == "late_capture"


def test_independent_label_and_feature_windows():
    day = Timeframe.D1.ms
    records = []
    for i in range(400):
        close = CLOSE + i * day
        body = capture(close - Timeframe.M15.ms) | {"first_at": close - 3 * day, "candidates": [{}]}
        label = {"acted": True, "ambiguous": False, "funding_r": 0, "exit": "sl" if i % 4 < 2 else "tp"}
        records.append({"close_at": close, "settled_at": close + 2 * day, "data": body,
                        "outcome": {"candidates": [label]}})
    folds = choose_folds(records)
    assert [len(fold) for fold in folds] == list(FOLD_MINIMUMS)
    for fold in folds:
        assert all(a["settled_at"] <= b["close_at"] for a, b in pairwise(fold))
    for earlier, later in pairwise(folds):
        assert later[0]["data"]["first_at"] >= earlier[-1]["settled_at"] + 7 * day


def test_trial_waits_for_mature_data_and_registers_once(tmp_path):
    store = QuantStudies(tmp_path / "paper.sqlite")
    opened = store.claim(ENGINE, CLOSE + 20_000)
    assert opened
    probe = {"side": "long", "entry": 100, "stop": 95, "target1": 115, "rr1": 3.0, "invalidation": None}
    day = Timeframe.D1.ms
    rows = []
    for i in range(300):
        close = CLOSE + (1 + i) * day
        outcome = i % 2 == 0
        data = capture(close - day) | {"confidence": 0.85 if outcome else 0.2, "candidates": [probe]}
        cash = {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0}
        label = {"acted": True, "ambiguous": False, "funding_r": 0.0, "exit": "tp" if outcome else "sl",
                 "net_r": 3.0 if outcome else -1.0, "stress_r": 2.8 if outcome else -1.2}
        settled = {"champion": label, "candidates": [label], "cash": cash}
        rows.append((opened["study"], SYMBOL, close, close + 20_000, close + day, orjson.dumps(data),
                     orjson.dumps(settled)))
    with sqlite3.connect(store.path) as db:
        db.executemany("""INSERT INTO quant_observations
            (study,symbol,close_at,captured_at,settled_at,data,outcome,detail)
            VALUES (?,?,?,?,?,?,?,'on_time')""", rows)
    fit_ready(store, CLOSE + 5 * day)
    assert all(item["trial"] is None for item in store.summary())
    fit_ready(store, CLOSE + 400 * day)
    fit_ready(store, CLOSE + 401 * day)
    trials = [item["trial"] for item in store.summary() if item["trial"]]
    assert len(trials) == 1
    assert trials[0]["counts"] == list(FOLD_MINIMUMS)
    assert trials[0]["validation"]["point_brier"] < trials[0]["validation"]["base_brier"]
    assert trials[0]["status"] == "inconclusive"  # The return gate compares against the same trades.
