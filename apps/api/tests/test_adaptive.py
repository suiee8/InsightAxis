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
    assert report["streams"]["paper"]["completed"] == 1
    assert report["streams"]["paper"]["windows"]["count"] == 1
    assert report["streams"]["history"]["completed"] == 0
    assert "windows" not in report["streams"]["history"]
    assert report["streams"]["paper"]["markets"][SYMBOLS[0]] == report["metrics"]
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


def test_paper_windows_keep_skips_and_reserve_the_whole_horizon():
    first = sample(0)
    first["active"] = {"choice": "skip"}
    overlap = sample(1) | {"symbol": first["symbol"], "start": first["start"] + 1}
    other = sample(1) | {"start": first["start"]}
    following = sample(4) | {"start": first["end"]}
    imported = sample(3) | {"stream": "history"}
    dashboard = sample(2) | {"stream": "live"}
    result = a.paper_windows([overlap, other, imported, dashboard, following, first])
    assert result["count"] == 3 and not result["sameDecisions"]
    assert result["original"] == pytest.approx({"fills": 3, "net": 1.3, "stress": 0.8})
    assert result["adaptive"] == pytest.approx({"fills": 2, "net": 2.4, "stress": 2.0})


def test_unusable_first_paper_window_cannot_be_replaced_by_a_later_winner():
    bad = sample(0)
    bad["results"]["original"]["ambiguous"] = True
    overlap = sample(4) | {"start": bad["start"] + 1}
    assert a.paper_windows([bad, overlap])["count"] == 0
    legacy = sample(1)
    del legacy["results"]["original"]["stress_r"]
    result = a.paper_windows([legacy])
    assert result["original"]["stress"] is None and result["sameDecisions"]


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


def test_shared_policy_cannot_hide_one_losing_market_or_period():
    rows = [sample(i) for i in range(240)]
    for r in rows:
        if r["symbol"] == SYMBOLS[-1] and r["candidate"]["choice"] == "original":
            r["results"]["narrow"] = r["results"]["original"] | {"net_r": 0.6, "stress_r": -0.1}
            r["candidate"]["choice"] = "narrow"
    loss = compare(rows, 2)
    assert loss["gates"]["profit"] and loss["gates"]["coverage"]
    assert loss["market_returns"][SYMBOLS[-1]]["candidate_stress_r"] < 0
    assert not loss["gates"]["each_market_profitable"] and not loss["pass"]
    for r in rows[120:]:
        if "narrow" in r["results"]:
            r["results"]["narrow"].update(net_r=1.7, stress_r=1.5)
    unstable = compare(rows, 2)
    assert unstable["gates"]["profit"] and unstable["gates"]["each_market_profitable"]
    assert not unstable["gates"]["both_halves_profitable"] and not unstable["pass"]
    assert unstable["market_returns"] == compare(rows[::-1], 2)["market_returns"]


def test_no_evidence_for_one_market_never_advances():
    rows = [r for r in map(sample, range(360)) if r["symbol"] != SYMBOLS[-1]]
    out = compare(rows, 2)
    assert out["market_counts"][SYMBOLS[-1]] == 0
    assert out["market_returns"][SYMBOLS[-1]]["half_net_r"] == [0, 0]
    assert not out["pass"]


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


def test_loss_context_requires_evidence_and_keeps_legacy_shape():
    similar = [
        {"original": {"exit": "tp", "gross_r": 0.1, "net_r": -0.1}},
        {"original": {"exit": "sl", "recovered": True, "net_r": -1.1}},
        {"original": {"exit": "expired", "net_r": -0.1}},
        {"original": {"exit": "tp", "net_r": 2}},
    ] * 8
    ctx = a.loss_context(similar)
    assert ctx == {"n": 32, "cost_losses": 8, "recovered_stops": 8, "expired_losses": 8}
    d = D | {"loss_context": ctx}
    assert features(d, P) == features(D, P)
    assert features(d, P, loss_context=True)[-4:] == [1, 0.25, 0.25, 0.25]
    sparse = D | {"loss_context": a.loss_context(similar[:29])}
    assert features(sparse, P, loss_context=True)[-4:] == [0, 0, 0, 0]
    rows = [sample(i) for i in range(220)]
    x, y, _ = folds(rows)
    m = train(x, y, loss_context=True)
    assert m["loss_context"] and len(m["mean"]) == len(features(d, P)) + 5
    assert decide(d, a.alternatives(d), m)["choice"] != "opposite"


def test_reduced_losses_cannot_hide_worse_net_performance(monkeypatch):
    rows = [sample(i) for i in range(240)]
    for row in rows:
        row["results"]["weaker"] = {
            "acted": True,
            "net_r": 0.01,
            "stress_r": 0.005,
            "funding_r": 0,
            "exit": "tp",
        }
        row["candidate"]["choice"] = "weaker"
    monkeypatch.setattr(a, "decide", lambda *args: {"choice": "weaker"})
    assert a.qualify(rows, {}) is None
    assert not compare(rows, 2)["gates"]["profit"]


def test_loss_context_is_frozen_at_close(tmp_path):
    q = QuantStudies(tmp_path / "ledger")
    with q.connect() as db:
        for i in (0, 1):
            d = D | {"as_of": D["as_of"] - (i + 1) * DAY_MS}
            captured = T - (i + 1) * DAY_MS
            key = a.record(db, ENGINE, "15m", SYMBOLS[0], d, captured)["id"]
            results = {"original": {"acted": True, "net_r": -1, "funding_r": 0, "exit": "expired"}}
            db.execute(
                "UPDATE adaptive_log SET result=?,settled=? WHERE id=?",
                (record_json.dumps(results), T + i, key),
            )
        now = a.record(db, ENGINE, "15m", SYMBOLS[0], D, T + 2)
        assert now["similar"] == 1
        body = db.execute("SELECT body FROM adaptive_log WHERE id=?", (now["id"],)).fetchone()
        assert record_json.loads(body[0])["data"]["loss_context"]["expired_losses"] == 1


def test_dense_captures_do_not_crowd_out_independent_history(tmp_path):
    q = QuantStudies(tmp_path / "ledger")
    body = record_json.dumps({"data": D})
    result = record_json.dumps({"original": {"acted": True, "net_r": 1, "funding_r": 0}})
    with q.connect() as db:
        db.executemany(
            "INSERT INTO adaptive_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            [
                (
                    str(i),
                    SCOPE,
                    "paper",
                    SYMBOLS[0],
                    "15m",
                    T + i * MS,
                    T + (i + 48) * MS,
                    0,
                    body,
                    result,
                    T + (i + 48) * MS,
                )
                for i in range(1500)
            ],
        )
        rows = a.comparable_outcomes(db, SCOPE, SYMBOLS[0], D, T + 1500 * MS, MS)
        assert len(rows) == 31
        assert not a.comparable_outcomes(db, SCOPE, SYMBOLS[1], D, T + 1500 * MS, MS)


def test_failed_calibration_never_reaches_validation(monkeypatch):
    rows = [sample(i) for i in range(220)]

    def reject_calibration(group, choices):
        assert len(group) == 60
        return None

    monkeypatch.setattr(a, "score_choices", reject_calibration)
    trials = a.fit(rows, SCOPE, T + 221 * DAY_MS)
    assert len(trials) == 2 and all(score is None for score, _ in trials)


def test_loss_aware_model_rejects_cost_dominated_targets():
    low_risk = P | {"entry": 100, "stop": 99.9, "target1": 100.2}
    data = D | {"champion": low_risk, "context": {"atr": 0.1}}
    plans = {"original": low_risk}
    legacy = constant_model(-4)
    assert decide(data, plans, legacy)["action"] == "accepted"
    model = constant_model(-4) | {"loss_context": True}
    for v in model["weights"]:
        v.extend([0] * 5)
    model["mean"].extend([0] * 5)
    model["scale"].extend([1] * 5)
    assert decide(data, plans, model)["action"] == "rejected"
    assert decide(D, {"original": P}, model)["action"] == "accepted"


def test_cost_attribution_excludes_missing_or_ambiguous_components():
    plan = {"acted": True, "gross_r": 0.2, "cost_r": 0.22, "funding_r": 0.01, "net_r": -0.01, "exit": "tp"}
    rows = [
        {"results": {"original": arm, "skip": a.CASH}, "active": {"choice": "skip"}}
        for arm in [plan, plan | {"ambiguous": True}, plan | {"funding_r": None}, a.CASH]
    ]
    result = a.metrics(rows)
    assert not result["sameDecisions"]
    assert result["adaptive"]["costs"]["n"] == 0
    assert result["original"]["costs"] == {
        "n": 1,
        "gross": 0.2,
        "execution": 0.22,
        "funding": 0.01,
        "erased": 1,
        "losingTargets": 1,
        "overRisk": 0,
        "maxCost": 0.22,
    }


def test_forward_totals_do_not_mix_in_imported_losses():
    original = sample(1)
    imported = sample(3) | {"stream": "history"}
    imported["results"]["original"].update(gross_r=-1.0, cost_r=20.0, net_r=-21.0)
    streams = a.stream_metrics([original, imported], {"paper": (4, 2), "history": (1, 1)})
    assert streams["paper"]["excluded"] == 1
    assert streams["paper"]["metrics"]["sameDecisions"]
    assert streams["paper"]["metrics"]["original"]["net"] == pytest.approx(1.2)
    assert streams["history"]["metrics"]["original"]["net"] == -21
    assert streams["history"]["metrics"]["original"]["costs"]["overRisk"] == 1
    assert streams["history"]["metrics"]["original"]["costs"]["maxCost"] == 20
    assert streams["live"]["metrics"]["original"]["costs"]["maxCost"] is None
    assert "execution cost reached the full stop distance" in a.tags(imported)


def test_lazy_replay_keeps_ties_late_settlements_and_reserved_windows(tmp_path, monkeypatch):
    q = QuantStudies(tmp_path / "history")
    with q.connect() as db:

        def add(key, offset, symbol, stream, settled, ambiguous=False):
            r = sample(1)
            r["results"]["original"]["ambiguous"] = ambiguous
            body = record_json.dumps({"data": r["data"]})
            db.execute(
                "INSERT INTO adaptive_log VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (
                    key,
                    SCOPE,
                    stream,
                    symbol,
                    "15m",
                    T + offset,
                    T + offset + 48 * MS,
                    0,
                    body,
                    record_json.dumps(r["results"]),
                    T + settled * DAY_MS,
                ),
            )

        add("first", 0, SYMBOLS[3], "history", 1)
        add("second", 0, SYMBOLS[2], "history", 1)
        add("late", 0, SYMBOLS[3], "paper", 2, ambiguous=True)
        add("overlap", MS, SYMBOLS[3], "paper", 1)
        add("next", 48 * MS, SYMBOLS[3], "paper", 2)
        decode = a.unpack
        for days in (1, 2, 1):
            cutoff = T + days * DAY_MS
            expected = list(
                a.independent(
                    decode(r)
                    for r in db.execute(
                        "SELECT * FROM adaptive_log WHERE scope=? AND result IS NOT NULL "
                        "AND settled<=? ORDER BY start",
                        (SCOPE, cutoff),
                    )
                )
            )
            seen = []

            def track(row, seen=seen):
                seen.append(row["id"])
                return decode(row)

            monkeypatch.setattr(a, "unpack", track)
            assert list(a.settled_rows(db, SCOPE, cutoff)) == expected
            assert "overlap" not in seen
            if days == 2:
                assert "first" not in seen and "late" in seen
                assert [r["id"] for r in expected] == ["second", "next"]


def test_threshold_reuse_matches_independent_scoring():
    rows = [sample(i) for i in range(710)]
    for i, r in enumerate(rows):
        r["plans"]["alternate"] = P | {"entry": 99.5, "rr1": 3}
        r["results"]["alternate"] = r["results"]["original"] | {"net_r": 0.2 if i % 2 else -0.3}
    training, calibration, validation = folds(rows)
    expected = []
    for tree, loss_context in [(False, False), (False, True), (True, False)]:
        model = train(training, calibration, tree, loss_context=loss_context)
        options = []
        for t in (0.1, 0.15, 0.2):
            score = a.qualify(calibration, model | {"threshold": t})
            if score is not None:
                options.append((score, t))
        threshold = min(options)[1] if options else 0.2
        expected.append(
            (a.qualify(validation, model | {"threshold": threshold}) if options else None, threshold)
        )
    results = a.fit(rows, SCOPE, T)
    assert [(score, model["threshold"]) for score, model in results] == expected
