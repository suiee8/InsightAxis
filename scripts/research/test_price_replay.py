import json
from collections import Counter
from pathlib import Path

import pytest
from price_replay import RUNS, checks, old_reasons, priced
from stop_replay import fingerprint


def test_gold_reference_open_is_on_stop():
    plan = {
        "entry": 3769.22,
        "side": "long",
        "stop": 3760.9878522181834,
        "target1": 3786.39,
    }
    out, errors = priced(plan, 3760.99, 6, None, "0.01")
    assert out is None
    assert "open.stop_under_one_tick" in errors
    assert "open.below_half_atr" in errors
    assert "decision.cost_above_quarter" in errors
    assert plan["stop"] == 3760.9878522181834


@pytest.mark.parametrize("sign,side", [(1, "long"), (-1, "short")])
def test_tick_rounding_and_recheck(sign, side):
    p = {
        "entry": 100,
        "side": side,
        "stop": 100 - sign * 2.004,
        "target1": 100 + sign * 4.006,
    }
    out, errors = priced(p, 100, 1, 0.02, "0.01")
    assert not errors
    assert out["stop"] == 100 - sign * 2
    assert out["target1"] == 100 + sign * 4.01
    assert priced(p, 100 - sign * 0.1, 1, 0.02, "0.01")[0] is None
    assert priced(p, 100 + sign * 1.5, 1, 0.02, "0.01")[0] is None
    assert priced(p, 100.005, 1, None, "0.01")[0] is None
    assert "below_volatility_floor" in old_reasons(
        dict(p, atr=1, sigma=0.02), 100 - sign * 0.1
    )


def test_rounding_does_not_rescue_failed_raw_distance():
    p = {"entry": 100, "side": "long", "stop": 98.004, "target1": 104}
    assert priced(p, 100, 1, 0.02, "0.01")[0] is None
    assert "below_volatility_floor" in checks(p, 100, 1, 0.02, "0.01")


def test_published_reconciliation():
    report = json.loads(
        (Path(__file__).parents[2] / "docs/price-replay-results.json").read_bytes()
    )
    family = fingerprint(report["manifest"])
    trials = report["trials"]
    assert len(trials) == len(set(RUNS)) == 24
    assert len({t["id"] for t in trials}) == 24
    for t in trials:
        s, r = t["spec"], t["result"]
        assert s["family"] == family and fingerprint(s) == t["id"]
        assert r["status"] == "disabled" and r["gated"]["acted"][1] == 0
        if r["longest"] < 1049:
            assert r["n"] == 0 and r["reasons"][0] == "Insufficient continuous history"
    rows = report["legacy_proposals"]
    assert len({(x["trial"], x["decision"]) for x in rows}) == 65
    assert all(bool(x["reasons"]) != x["acted"] for x in rows)
    assert sum(x["acted"] for x in rows) == 22
    counts = Counter(x["reasons"][0] for x in rows if x["reasons"])
    assert counts == {
        "below_volatility_floor": 25,
        "below_half_atr": 2,
        "reward_below_risk": 15,
        "above_five_atr": 1,
    }
