import json
from datetime import date
from pathlib import Path

import pytest
from audit_intervals import recheck
from interval_inventory import DENY, HIGH, MS, Partition, check, epoch_ms, runs
from interval_replay import CUTOFF, PAIRS, boundaries, compare, fingerprint


@pytest.mark.parametrize(
    "lo,hi",
    [
        (date(2025, 3, 1), date(2025, 4, 1)),
        (date(2026, 10, 1), date(2026, 11, 1)),
        (date(2025, 2, 1), date(2025, 4, 1)),
    ],
)
def test_denies_before_open(lo, hi):
    with pytest.raises(ValueError):
        check(Partition("BTCUSDT", "um", "klines", "5m", lo, hi))
    with pytest.raises(ValueError):
        recheck("ETHUSDT", epoch_ms(lo), epoch_ms(hi), [])


def test_no_early_metals():
    with pytest.raises(ValueError):
        check(
            Partition(
                "XAUUSDT", "um", "klines", "5m", date(2024, 1, 1), date(2024, 2, 1)
            )
        )
    check(Partition("ETHUSDT", "um", "klines", "5m", date(2025, 2, 1), DENY[0]))


def test_native_mismatch_resets_consuming_intervals():
    months = []
    for i in (1, 2, 3):
        lo = epoch_ms(date(2024, i, 1))
        end = date(2024, i + 1, 1)
        months.append(
            {
                "from": lo,
                "end": str(end),
                "fine": (epoch_ms(end) - lo) // 300000,
                "verified": list(HIGH),
            }
        )
    doc = {"months": months}
    assert len(runs(doc, "1h")) == 1
    months[1]["verified"].remove("4h")
    assert len(runs(doc, "1h")) == len(runs(doc, "4h")) == 2
    assert len(runs(doc, "1d")) == 1
    months[1]["fine"] -= 1
    with pytest.raises(ValueError):
        runs(doc, "1d")


@pytest.mark.parametrize("tf,width", [("1h", 120), ("4h", 294), ("1d", 1764)])
def test_plan_fold_width_and_support(tf, width):
    edges = boundaries(tf)
    assert edges == [CUTOFF - i * width * MS for i in (3, 2, 1, 0)]
    cash = {"acted": False, "net_r": 0}
    missing = {"acted": True, "net_r": None}
    rows = [{"decision_at": edge, "arms": [cash, cash]} for edge in edges[:-1]]
    rows.append({"decision_at": edges[2] + MS, "arms": [missing, cash]})
    result = compare(rows, edges, 1)
    assert result["folds"] == [1, 1, 1]
    assert result["unpriced"] == 1 and "net_r" not in result


def test_bound_report_and_no_activation():
    root = Path(__file__).parents[2] / "docs"
    doc = json.loads((root / "interval-recovery.json").read_bytes())
    family = doc["family"]
    assert len(doc["trials"]) + family["prior"] == family["cap"] == 229
    assert family["eligible"] is False
    assert {
        (x["spec"]["symbol"], x["spec"]["timeframe"]) for x in doc["trials"]
    } == set(PAIRS)
    for trial in doc["trials"]:
        spec, result = trial["spec"], trial["result"]
        assert trial["id"] == fingerprint(spec) and spec["family"] == fingerprint(
            family
        )
        assert result["status"] == "disabled" and result["gated"]["acted"][1] == 0
        assert result["n"] == sum(
            result["diagnostic"][k]
            for k in ("n", "unpriced", "ambiguous_after_funding")
        )
        assert all(hi <= CUTOFF for lo, hi in result["spans"])
    checks = json.loads((root / "interval-funding-checks.json").read_bytes())
    assert sum(checks["counts"].values()) == sum(
        x["result"]["diagnostic"]["unpriced"] for x in doc["trials"]
    )
