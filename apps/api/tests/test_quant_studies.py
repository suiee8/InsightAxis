"""Timing, isolation and causal folds for new paper studies."""

import sqlite3
from itertools import pairwise
from types import SimpleNamespace

from insightaxis_api import record_json
from insightaxis_api.ledger.quant_scoring import FOLD_MINIMUMS, choose_folds, fit_ready, paired_validation
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.ledger.quant_worker import resolve
from insightaxis_api.ledger.shadow_policy import ADMISSION_MS
from insightaxis_api.store import Bars
from insightaxis_api.timeframes import Timeframe

CLOSE = 1_796_947_200_000  # UTC midnight, all four studies coincide.
ENGINE = "a" * 16
SYMBOL = "BTC/USDT"


def capture(bar):
    return {"as_of": bar, "first_at": bar, "packet_hash": "a" * 64, "confidence": 0.5,
            "volatility": 0.5, "trend": 0, "market_return": 0, "volume_ratio": 1,
            "context": {}, "champion": None, "candidates": []}


def test_missing_assessment_expires_after_admission(tmp_path, monkeypatch):
    store = QuantStudies(tmp_path / "paper.sqlite")
    deadline = CLOSE + ADMISSION_MS
    tf = Timeframe.H1
    monkeypatch.setattr("insightaxis_api.ledger.quant_studies.time.time", lambda: deadline / 1000)
    assert store.assessment(SYMBOL, tf, CLOSE - tf.ms)["status"] == "awaiting_capture"
    monkeypatch.setattr("insightaxis_api.ledger.quant_studies.time.time", lambda: (deadline + 10) / 1000)
    assert store.assessment(SYMBOL, tf, CLOSE - tf.ms) == {"status": "missed_capture", "close_at": CLOSE}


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
        rows.append((opened["study"], SYMBOL, close, close + 20_000, close + day, record_json.dumps(data),
                     record_json.dumps(settled)))
    with sqlite3.connect(store.path) as db:
        insert = """INSERT INTO quant_observations
            (study,symbol,close_at,captured_at,settled_at,data,outcome,detail)
            VALUES (?,?,?,?,?,?,?,'on_time')"""
        # A dense prefix of abstentions must not hide later trainable observations.
        db.executemany(insert, ((opened["study"], SYMBOL, CLOSE - 25_000 + i, CLOSE, CLOSE,
                                record_json.dumps(capture(CLOSE)), b"{}") for i in range(20_001)))
        db.executemany(insert, rows)
    fit_ready(store, CLOSE + 5 * day)
    assert all(item["trial"] is None for item in store.summary())
    fit_ready(store, CLOSE + 400 * day)
    fit_ready(store, CLOSE + 401 * day)
    trials = [item["trial"] for item in store.summary() if item["trial"]]
    assert len(trials) == 1
    assert trials[0]["counts"] == list(FOLD_MINIMUMS)
    assert trials[0]["validation"]["point_brier"] < trials[0]["validation"]["base_brier"]
    assert trials[0]["status"] == "inconclusive"  # The return gate compares against the same trades.


def test_validation_includes_cash_and_excludes_missing_analysis():
    cash = {"acted": False, "net_r": 0.0, "stress_r": 0.0, "funding_r": 0.0}
    trade = cash | {"acted": True, "net_r": -1.0}

    def row(close, champion, context=None):
        return {"close_at": close, "settled_at": close + 5,
                "data": capture(close) | {"context": context or {}},
                "outcome": {"champion": champion, "cash": cash}}

    result = list(paired_validation([row(CLOSE, cash), row(CLOSE + 1, trade), row(CLOSE + 5, trade),
                                     row(CLOSE + 10, cash, {"status": "analysis_unavailable"})], {}, CLOSE))
    returns = [(champion["net_r"], challenger["net_r"]) for _, champion, challenger in result]
    assert returns == [(0, 0), (-1, 0)]


async def test_quantitative_worker_settles_all_four_markets(tmp_path):
    store = QuantStudies(tmp_path / "paper.sqlite")
    now = CLOSE + 20_000
    span = Timeframe.M15.ms
    start = CLOSE + span
    finish = start + 48 * span + 15_000
    plan = {"side": "long", "entry": 100, "stop": 95, "target1": 110, "rr1": 2, "invalidation": None}
    captured = set()
    while job := store.claim(ENGINE, now):
        tf = Timeframe(job["timeframe"])
        body = capture(CLOSE - tf.ms)
        if tf == Timeframe.M15:
            captured.add(job["symbol"])
            body.update(champion=plan, candidates=[plan])
        assert store.finish(job["lease"], body, now)

    funded = set()

    async def funding(symbol, since, end):
        funded.add(symbol)
        assert since == start and end == start + 48 * span
        return [(start + span, 0.001, 100)]

    async def candles(venue, symbol, timeframe, *, since, end, limit):
        assert (venue, timeframe, limit) == ("binance", Timeframe.M15, 48)
        assert (since, end) == (start, start + 47 * span)
        return SimpleNamespace(stale=False, bars=Bars.from_rows([
            (start + i * span, 100, 111, 99, 105, 10) for i in range(limit)
        ]))

    assert not store.due(finish - 1)
    feed = SimpleNamespace(get=candles, providers={"binance": SimpleNamespace(paper_funding=funding)})
    settled = set()
    for row in store.due(finish):
        outcome = await resolve(feed, row, finish)
        assert outcome["champion"]["exit"] == "tp"
        assert outcome["champion"]["mfe_r"] == 2.0
        assert not outcome["challenger"]["acted"]
        store.settle(row, finish, outcome)
        settled.add(row["symbol"])
    assert len(captured) == 4 and settled == captured
    assert funded == {symbol for symbol in captured if ":" in symbol}
    assert not store.due(finish)
