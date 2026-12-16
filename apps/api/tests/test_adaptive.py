from types import SimpleNamespace

import numpy as np
import pytest

from insightaxis_api import record_json
from insightaxis_api.ledger import adaptive as a
from insightaxis_api.ledger.adaptive_model import SYMBOLS, compare, decide, features, folds, train
from insightaxis_api.ledger.learning_calibration import DAY_MS, EMBARGO_MS
from insightaxis_api.ledger.quant_studies import QuantStudies
from insightaxis_api.provenance import json_sha256
from insightaxis_api.store import Bars

T = 1800000000000
MS = 900000
ENGINE = "f" * 16
SCOPE = ENGINE + "/15m"
P = {"side": "long", "entry": 100.0, "stop": 98.0, "target1": 104.0, "rr1": 2.0, "invalidation": None}
D = {
    "context": {"atr": 2.0, "entry_edge": 99.5, "higher": "short", "setup": "breakout"},
    "as_of": T - MS,
    "first_at": T - 100 * MS,
    "confidence": 0.8,
    "volatility": 0.9,
    "trend": 1,
    "market_return": 0.02,
    "volume_ratio": 1.0,
    "champion": P,
    "candidates": [],
    "symbol": SYMBOLS[0],
    "packet_hash": "a" * 64,
    "inputs_hashes": ["a" * 64],
}


def bars():
    return Bars(T + MS * np.arange(1, 49), *[np.full(48, x) for x in (100.0, 101.0, 99.9, 100.0, 12.0)])


def test_alternatives_and_stop_first():
    plans = a.alternatives(D)
    assert plans["opposite"]["stop"] == 102 and plans["opposite"]["target1"] == 96
    b = bars()
    r = {"plans": plans, "tf": "15m"}
    assert a.evaluate(r, b, [])["pullback"]["reason"] == "unfilled"
    b.l[1] = 95
    b.h[2] = 105
    outcomes = a.evaluate(r, b, [])
    assert outcomes["original"]["recovered"] and outcomes["original"]["net_r"] < 0
    assert outcomes["opposite"]["net_r"] > 0 and outcomes["pullback"]["net_r"] < 0
    b.h[1] = 105
    assert a.evaluate(r, b, [])["original"]["ambiguous"]


@pytest.mark.asyncio
async def test_durable_retry_and_duplicate(tmp_path):
    q = QuantStudies(tmp_path / "db")
    with q.connect() as db:
        args = (db, ENGINE, "15m", SYMBOLS[0], D, T)
        assert a.record(*args) == a.record(*args)
    q = QuantStudies(tmp_path / "db")
    assert a.report(q)["count"] == 1
    b = bars()

    async def get(*args, **kwargs):
        return SimpleNamespace(bars=b, stale=False)

    history = SimpleNamespace(get=get)
    b.ts[3] += 1
    await a.settle(q, history, T + DAY_MS)
    assert a.report(q)["completed"] == 0
    b.ts[3] -= 1
    await a.settle(q, history, T + 2 * DAY_MS)
    await a.settle(q, history, T + 3 * DAY_MS)
    a.cycle(q, T + 3 * DAY_MS)
    report = a.report(q)
    assert report["completed"] == 1 and report["states"][SCOPE]["samples"] == 1
    assert "higher timeframe conflict" in report["reviews"][0]["tags"]


def constant_model(loss):
    n = len(features(D, P))
    return dict(
        version=1,
        scope=SCOPE,
        mean=[0] * n,
        scale=[1] * n,
        threshold=0.2,
        weights=[[0] * (n + 1), [0] * (n + 1), [1] + [0] * n],
        cal=[[loss, 0], [1, 0]],
    )


def install(q, m):
    key = json_sha256(m)
    with q.connect() as db:
        db.execute("INSERT INTO adaptive_models VALUES(?,?,?,?)", (key, SCOPE, T, record_json.dumps(m)))
        a.save(db, SCOPE, a.state(db, SCOPE) | {"active": key})
    return key


def test_live_veto_never_reverses_or_invents(tmp_path):
    q = QuantStudies(tmp_path / "db")
    install(q, constant_model(1))
    v = dict(
        venue="binance",
        symbol=SYMBOLS[0],
        engineFingerprint=ENGINE,
        timeframe="15m",
        asOf=T - MS,
        bias="long",
        confidenceScore=80,
        packetHash=D["packet_hash"],
        plan=P | {"targets": [104], "rr": [2]},
    )
    c = {k: x for k, x in D.items() if k != "symbol"}
    patch = a.apply_live(q, v, c, T + 1)
    assert patch["plan"] is None and patch["bias"] == "no_trade" and v["plan"]
    assert (
        a.apply_live(q, v | {"plan": None, "bias": "no_trade"}, c | {"champion": None}, T + 1)["adaptive"][
            "action"
        ]
        == "no trade"
    )
    a.control(q, "restore")
    assert a.apply_live(q, v, c, T + 1)["adaptive"]["action"] == "paused"
    assert a.report(q)["paused"]


def test_corrupt_artifact_and_rejected_signal_settlement(tmp_path):
    q = QuantStudies(tmp_path / "db")
    install(q, constant_model(1))
    with q.connect() as db:
        assert a.record(db, ENGINE, "15m", SYMBOLS[0], D, T)["choice"] == "skip"
        r = a.unpack(db.execute("SELECT * FROM adaptive_log").fetchone())
        assert a.evaluate(r, bars(), [])["original"]["acted"]
        db.execute("UPDATE adaptive_models SET body=?", (b"bad",))
        assert a.record(db, ENGINE, "15m", SYMBOLS[1], D, T)["action"] == "unvalidated"
        assert a.state(db, SCOPE)["active"] == a.BASE


def sample(i):
    start = T + i * DAY_MS
    profit = i % 3 != 0
    arm = {
        "exit": "tp" if profit else "sl",
        "acted": True,
        "net_r": 1.2 if profit else -1.1,
        "stress_r": 1 if profit else -1.2,
        "funding_r": 0,
    }
    return dict(
        start=start,
        end=start + MS,
        settled=start + 2 * MS,
        symbol=SYMBOLS[i % 4],
        stream="paper",
        id=str(i),
        plans={"original": P},
        data=D | {"first_at": start - DAY_MS, "confidence": 0.8 if profit else 0.3},
        results={"original": arm, "skip": a.CASH},
        active={"choice": "original"},
        candidate={"choice": "original" if profit else "skip", "loss": 0.01, "target": 0.99},
    )


def test_purged_training_and_decisions():
    rows = [sample(i) for i in range(220)]
    assert len(list(a.independent(rows + rows))) == len(rows)
    x, y, z = folds(rows)
    assert x[-1]["settled"] + EMBARGO_MS <= y[0]["data"]["first_at"]
    assert y[-1]["settled"] + EMBARGO_MS <= z[0]["data"]["first_at"]
    for tree in (False, True):
        m = train(x, y, tree)
        assert decide(D, a.alternatives(D), m)["choice"] != "opposite"
        assert decide(D | {"confidence": 0.3}, a.alternatives(D), m)["choice"] == "skip"


def test_gates_and_rollback():
    rows = [sample(i) for i in range(240)]
    assert compare(rows, 2)["pass"]
    assert not compare(rows[:90], 2)["pass"]
    assert not compare([r | {"candidate": {"choice": "skip"}} for r in rows], 2)["pass"]
    assert not compare([r | {"candidate": r["active"]} for r in rows], 2)["pass"]
    reverse = [r | {"previous": r["candidate"]} for r in rows]
    assert compare(a.rollback_window(reverse), 2)["interval"][0] < 0


def test_automatic_deployment_then_regression_rollback(tmp_path):
    q = QuantStudies(tmp_path / "db")
    m = constant_model(-4)
    key = json_sha256(m)
    with q.connect() as db:
        db.execute("INSERT INTO adaptive_models VALUES(?,?,?,?)", (key, SCOPE, T, record_json.dumps(m)))
        a.save(db, SCOPE, a.state(db, SCOPE) | {"candidate": key})
    for batch in range(2):
        with q.connect() as db:
            for i in range(360):
                r = sample(i + batch * 360)
                ref = {"choice": "original", "version": "original"}
                trial = r["candidate"] | {"version": key}
                if batch:
                    trial["choice"] = "original" if i % 3 == 0 else "skip"
                body = dict(
                    data=r["data"],
                    plans=r["plans"],
                    captured=r["start"] - MS,
                    active=trial if batch else ref,
                    candidate=ref if batch else trial,
                    previous=ref,
                    original=None,
                )
                db.execute(
                    "INSERT INTO adaptive_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        r["id"],
                        SCOPE,
                        "paper",
                        r["symbol"],
                        "15m",
                        r["start"],
                        r["end"],
                        0,
                        record_json.dumps(body),
                        record_json.dumps(r["results"]),
                        r["settled"],
                    ),
                )
        a.cycle(q, T + ((batch + 1) * 360 - 1) * DAY_MS + 3 * MS)
        with q.connect() as db:
            assert a.state(db, SCOPE)["active"] == ("original" if batch else key)
    assert "automatic rollback" in [x["action"] for x in a.report(q)["events"]]


def test_adjustment_preserves_side_and_risk():
    m = constant_model(-3)
    # Reward the lower target over the reference 2R plan.
    idx = features(D, P).index(2.0)
    m["weights"][2][idx + 1] = -0.1
    plans = a.alternatives(D)
    decision = decide(D, plans, m)
    assert decision["action"] == "adjusted"
    p = plans[decision["choice"]]
    assert p["side"] == "long" and p["rr1"] >= 1 and abs(p["entry"] - p["stop"]) <= 2


def test_authenticated_review_and_live_save(client):
    import time

    from .conftest import AUTH

    path = "/api/v1/learning/quant/adaptive"
    client.signed_by_default = False  # Only requests with explicit fixture credentials are signed.
    assert client.get(path).status_code in (401, 403)
    assert (
        client.post(path + "/restore", headers=AUTH | {"origin": "https://evil.example"}).status_code == 403
    )
    install(client.app.state.quant, constant_model(1))
    now = int(time.time() * 1000)
    close = now - now % MS
    capture = {k: v for k, v in D.items() if k != "symbol"} | {
        "as_of": close - MS,
        "first_at": close - 100 * MS,
    }
    v = dict(
        id="adaptive-http",
        venue="binance",
        symbol=SYMBOLS[0],
        engineFingerprint=ENGINE,
        timeframe="15m",
        createdAt=now,
        source="engine",
        asOf=close - MS,
        bias="long",
        confidenceScore=80,
        packetHash=D["packet_hash"],
        plan=P | {"targets": [104], "rr": [2]},
        adaptiveCapture=capture,
    )
    receipt = client.post("/api/v1/verdicts", json=v, headers=AUTH)
    assert receipt.status_code == 201
    assert receipt.json()["adaptivePatch"]["plan"] is None
    assert client.get("/api/v1/verdicts/adaptive-http", headers=AUTH).json()["bias"] == "no_trade"
    assert client.get(path, headers=AUTH).json()["count"] == 1
    assert client.post(path + "/restore", headers=AUTH).status_code == 200
    assert client.get(path, headers=AUTH).json()["paused"]
