"""Small synthetic cases for the research path, with no strategy outcomes from Binance."""

import json
import shutil
import subprocess
from itertools import pairwise

import duckdb
import numpy as np
import pytest
import run_benchmarks
from archive_inputs import (
    HOLDOUT,
    TRAIN,
    VALIDATION,
    ArchiveUnavailable,
    check_receipts,
    required_input_archive_keys,
    validated_input,
)
from run_benchmarks import REPO, folds, read_grid, selection
from simulation import (
    DAY,
    CandleSeries,
    Costs,
    Plan,
    Variant,
    funding_per_bar,
    momentum_portfolio,
    simulate_sleeve,
)

ENGINE = Variant("B3-1d", "ENGINE", "1d", "B3")


def test_reported_attempts_block_the_grid_before_any_data_access(
    tmp_path, monkeypatch, capsys
):
    output = tmp_path / "development"
    monkeypatch.setattr("sys.argv", ["run_benchmarks.py", "--output", str(output)])
    monkeypatch.setattr(
        run_benchmarks, "validated_input", lambda _: pytest.fail("market data read")
    )
    assert run_benchmarks.main() == 2
    assert (
        "21 recorded attempts plus 21 planned exceed the 30-trial budget"
        in capsys.readouterr().err
    )
    assert not output.exists()


def test_cached_result_must_match_variant_id_and_fingerprint(tmp_path):
    path = tmp_path / "result.json"
    meta = {"evaluation_code_sha256": "code", "protocol_sha256": "protocol"}
    fingerprint = run_benchmarks.trial_fingerprint(ENGINE, meta)
    result = {"id": ENGINE.id, "fingerprint": fingerprint}
    path.write_text(json.dumps(result), encoding="utf-8")
    assert run_benchmarks.load_cached_trial(path, ENGINE, meta) == result
    for field in result:
        path.write_text(json.dumps({**result, field: "wrong"}), encoding="utf-8")
        with pytest.raises(ValueError, match="does not match registered trial"):
            run_benchmarks.load_cached_trial(path, ENGINE, meta)


def test_preflight_identifies_legacy_receipt_format():
    with duckdb.connect() as db:
        db.execute("CREATE TABLE archives(format INTEGER)")
        db.execute("INSERT INTO archives VALUES (1)")
        with pytest.raises(ArchiveUnavailable, match=r"expected format 2, found \[1\]"):
            check_receipts(db)


def test_preflight_rejects_missing_required_spot_hourly_receipt():
    missing_key = "klines/spot/BTCUSDT/1h/2021-10-01"
    with duckdb.connect() as db:
        db.execute("CREATE TABLE archives(format INTEGER, key VARCHAR, status VARCHAR)")
        db.executemany(
            "INSERT INTO archives VALUES (2, ?, 'imported')",
            [
                (key,)
                for key in required_input_archive_keys()
                if key != missing_key
            ],
        )
        with pytest.raises(ArchiveUnavailable, match=missing_key):
            check_receipts(db)


def series(openings, highs, lows, closes, *, start=0, name="BTCUSDT", market="um"):
    a = np.asarray(openings, dtype=float)
    return CandleSeries(
        name,
        market,
        "1d",
        np.arange(start, start + len(a) * DAY, DAY),
        a,
        np.asarray(highs, dtype=float),
        np.asarray(lows, dtype=float),
        np.asarray(closes, dtype=float),
        np.full(len(a), 100.0),
        np.full(len(a), 50.0),
    )


def test_next_open_and_ambiguous_bar_and_gap_stop():
    bars = series(
        [95, 103, 105, 120],
        [100, 116, 110, 125],
        [91, 85, 99, 117],
        [98, 111, 108, 123],
    )
    zeros = np.zeros(4)
    plans = {DAY: Plan(1, 98, 90, 115)}
    for target_first, expected in [(False, -1), (True, 12 / 13)]:
        _, trades, _ = simulate_sleeve(
            bars,
            ENGINE,
            plans,
            set(),
            (zeros, zeros),
            0,
            4 * DAY,
            Costs(0, target_first),
        )
        assert len(trades) == 1
        assert trades[0].entry_day == 1
        assert trades[0].net_r == pytest.approx(expected)

    bars = series(
        [95, 103, 80, 120], [100, 106, 120, 125], [91, 98, 79, 117], [98, 101, 108, 123]
    )
    _, trades, _ = simulate_sleeve(
        bars, ENGINE, plans, set(), (zeros, zeros), 0, 4 * DAY, Costs(0, True)
    )
    assert trades[0].outcome == "stop_gap"
    assert trades[0].net_r == pytest.approx(-23 / 13)


def test_flat_buy_hold_loses_fee_and_slippage_on_both_sides():
    bars = series([100, 100], [101, 101], [99, 99], [100, 100], market="spot")
    zeros = np.zeros(2)
    marks, trades, _ = simulate_sleeve(
        bars,
        Variant("B0-1d", "B0", "1d", "buy_hold"),
        {},
        set(),
        (zeros, zeros),
        0,
        2 * DAY,
        Costs(),
    )
    expected = 99.98 * 0.999 / (100.02 * 1.001)
    assert marks[-1] == pytest.approx(expected)
    assert trades[0].net_pnl == pytest.approx(expected - 1)


def test_funding_and_wave_close_exit_are_chronological():
    bars = series([100, 100, 90], [105, 102, 100], [97, 96, 88], [99, 96, 99])
    events = funding_per_bar(
        bars, np.array([0, DAY // 2, DAY, DAY * 2]), np.array([10.0, 1, 2, 4])
    )
    plans = {0: Plan(1, 99, 80, 120, invalidation=98)}
    _, trades, _ = simulate_sleeve(
        bars, ENGINE, plans, set(), events, 0, DAY * 3, Costs(0)
    )
    # Opening at 100 misses the first settlement, pays 1, then 2, then 4 on the position carried to day 2.
    # Invalidation on day 1 closes at the following open, 90, with settlement booked first.
    assert trades[0].net_r == pytest.approx((-10 - 7) / 20)


def test_weekly_momentum_attributes_funded_lots_without_lookahead():
    d = 200
    # Start on a UTC Monday after at least 91 prior daily closes.
    first = 102
    assert (first - 4) % 7 == 0
    instruments = {}
    for i in range(4):
        c = 100 + np.arange(d) * (1 + i)
        if i == 0:
            c[first] = 10_000  # This close is unavailable when the Monday entry trades.
        s = series(c.clip(max=1000), c, c * 0.99, c, name=f"asset-{i}", market="spot")
        instruments[s.name] = s
    result = momentum_portfolio(
        instruments, False, first * DAY, (first + 5) * DAY, Costs()
    )
    assert len(result.trades) == 3
    assert {t.instrument for t in result.trades} == {
        "spot:asset-1",
        "spot:asset-2",
        "spot:asset-3",
    }
    assert np.allclose(
        np.sum(list(result.contributions.values()), axis=0), result.returns
    )
    assert all(t.outcome == "segment" and t.entry_day == first for t in result.trades)


def test_split_embargo_and_empty_archive_gate(tmp_path):
    window = folds()
    assert len(read_grid()) == 21
    assert window[0][0] == TRAIN + 7 * DAY
    assert window[-1][1] == VALIDATION
    assert all(
        following[0] - prior[1] == 7 * DAY for prior, following in pairwise(window)
    )
    with pytest.raises(ArchiveUnavailable, match="history database does not exist"):
        validated_input(tmp_path)


def test_reporting_all_families_and_selection_references():
    days = 21
    x = np.sin(np.arange(days)) * 0.001
    rows = []
    for i, variant in enumerate(read_grid()):
        series = (x + 0.001 * i).tolist()
        rows.append(
            {
                "id": variant.id,
                "family": variant.family,
                "daily_nominal_returns": {"train": series, "validation": series},
                "purged_train_returns": [series] * 8,
                "metrics": {
                    "train": {"base": {"net_return": float(np.sum(series))}},
                    "validation": {"base": {"mean_r": 0.5}},
                },
            }
        )
    result = selection(rows)
    assert result["b1_reference"] == "B1-EMA-1d"
    assert result["candidate"] == "H6-1d"
    assert result["holdout"] == "sealed"
    assert result["pbo"]["joint"]["splits"] == 70
    assert all(r["metrics"]["validation"]["base"]["dsr"] is not None for r in rows)


@pytest.mark.skipif(
    not shutil.which("node"), reason="Node is required for the engine bridge"
)
def test_engine_bridge_guards_holdout(tmp_path):
    bundle = tmp_path / "engine.mjs"
    subprocess.run(
        ["node", "scripts/evidence/build_engine.mjs", str(bundle)], cwd=REPO, check=True
    )
    legal = {
        "symbol": "BTCUSDT",
        "timeframe": "1d",
        "market": "spot",
        "start": TRAIN,
        "end": HOLDOUT,
    }
    bars = [
        {
            "t": TRAIN + (i - 120) * DAY,
            "o": 100 + i,
            "h": 102 + i,
            "l": 99 + i,
            "c": 101 + i,
            "v": 100,
            "bv": 50,
            "closed": True,
        }
        for i in range(120)
    ]
    command = ["node", str(bundle)]
    result = subprocess.run(
        command,
        input=json.dumps({**legal, "bars": bars, "daily": bars}),
        text=True,
        capture_output=True,
        check=True,
    )
    assert len(json.loads(result.stdout.splitlines()[0])["engine"]) == 16
    denied = subprocess.run(
        command,
        check=False,
        input=json.dumps({**legal, "bars": [{"t": HOLDOUT}], "daily": []}),
        text=True,
        capture_output=True,
    )
    assert denied.returncode != 0
    assert "outside the registered development window" in denied.stderr


def test_fixed_trial_produces_serializable_split_sensitivities(tmp_path, monkeypatch):
    import run_benchmarks as runner

    first = TRAIN - 70 * DAY
    closes = np.arange(100.0, 185.0)
    spot = series(closes, closes + 1, closes - 1, closes, start=first, market="spot")
    um = series(closes, closes + 1, closes - 1, closes, start=first, market="um")
    inputs = {"1d": {spot.name: spot, um.name: um}}
    zeros = np.zeros(len(spot.ts))
    funding = {"1d": {name: (zeros, zeros) for name in inputs["1d"]}}
    split = {
        "train": (TRAIN, TRAIN + 7 * DAY),
        "validation": (TRAIN + 7 * DAY, TRAIN + 14 * DAY),
    }
    monkeypatch.setattr(runner, "SEGMENTS", split)
    monkeypatch.setattr(runner, "folds", lambda: list(split.values()))
    meta = {"protocol_sha256": "protocol", "evaluation_code_sha256": "fixture"}
    row = runner.run_trial(read_grid()[0], inputs, funding, tmp_path, {}, meta)
    assert set(row["metrics"]["validation"]) == {
        "base",
        "half",
        "double",
        "triple",
        "target_first",
    }
    base = row["metrics"]["validation"]["base"]
    assert base["by_asset"]["BTCUSDT"]["trades"] == 2
    assert base["by_instrument"]["um:BTCUSDT"]["trades"] == 1
    assert len(row["daily_nominal_returns"]["train"]) == 7
    assert (
        row["metrics"]["train"]["double"]["net_return"]
        < row["metrics"]["train"]["base"]["net_return"]
    )
    assert len(row["fingerprint"]) == 16
    json.dumps(row, allow_nan=False)
