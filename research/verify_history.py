"""Read-only verification of historical research exports. Never opens live storage."""

import io
import json
import subprocess
import sys
import zipfile
from hashlib import sha256
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent
RECEIPTS = json.loads((ROOT / "receipts.json").read_bytes())
DOWNLOADS = Path.home() / "Downloads"
BUNDLE = "drive-download-20261231T213026Z-1-001.zip"
SOURCES = {
    "2": ("Phase2-20261231-185607.zip", ""),
    "3": ("Phase3-20261231-185613.zip", ""),
    "4": (BUNDLE, "Phase4-20261231-190937/"),
    "5": (BUNDLE, "Phase5-20261231-192139/"),
    "5b": (BUNDLE, "Phase5B-20261231-195259/"),
    "5c": (
        "Phase5C-20261231-201527-20261231T211020Z-1-001.zip",
        "Phase5C-20261231-201527/",
    ),
}


def csv(phase, name):
    return pd.read_csv(ROOT / ("phase" + phase) / (name + ".csv"))


def archives(folder):
    inputs = {}
    for phase, (filename, prefix) in SOURCES.items():
        local = ROOT / ("phase" + phase)
        with zipfile.ZipFile(folder / filename) as archive:
            names = [
                n[len(prefix) :] for n in archive.namelist() if n.startswith(prefix)
            ]
            raw = archive.read(prefix + "manifest.json")
            assert (
                sha256(raw).hexdigest()
                == RECEIPTS[prefix + "manifest.json" if prefix else filename]
            )
            manifest = json.loads(raw)
            if phase == "3":
                assert archive.read("phase2.txt") == b"Phase2-20261231-182819"
                names.remove("phase2.txt")
            assert sorted(names) == sorted([*manifest, "manifest.json"]), phase
            if phase in ("2", "3"):
                inputs.update(manifest)
            else:
                assert json.loads((local / "manifest.json").read_bytes()) == manifest
            for key, expected in manifest.items():
                payload = archive.read(prefix + key)
                assert sha256(payload).hexdigest() == expected, (phase, key)
                if phase in ("2", "3"):
                    if not key.startswith("report/"):
                        continue
                elif "/" in key or key.endswith((".pdf", ".parquet")):
                    continue
                assert (local / key).read_bytes() == payload, (phase, key)
            print("Verified manifest", phase, len(manifest), flush=True)
            if phase == "5c":
                nulls = pd.read_parquet(
                    io.BytesIO(archive.read(prefix + "placebos.parquet"))
                )
                assert nulls.shape == (5000, 78)
                np.testing.assert_allclose(
                    nulls.max(axis=1),
                    csv(phase, "placebo_rankings").max_net_per_opportunity,
                )
    for phase, filename in (("4", "inputs"), ("5", "sources")):
        hashes = json.loads(
            (ROOT / ("phase" + phase) / (filename + ".json")).read_bytes()
        )["sha256"]
        assert all(inputs[key] == value for key, value in hashes.items())


def predictions(folder):
    """Reprice each strategy from saved decisions, including zero-call periods."""
    identity = ["market", "h", "t"]
    outcomes = ["ret", "tie", "barrier", "funding", "y"]
    reference = None
    for phase in ["5", "5b", "5c"]:
        filename, prefix = SOURCES[phase]
        table = csv(phase, "comparisons")
        models = list(table.model.unique())
        pieces = []
        with zipfile.ZipFile(folder / filename) as archive:
            for name in archive.namelist():
                if not name.startswith(prefix + "predictions/"):
                    continue
                d = pd.read_parquet(io.BytesIO(archive.read(name)))
                if "call_utc_min" in d:
                    assert (d.t - d.call_utc_min == 60).all()
                if phase == "5":
                    p = d[["p_flat", "p_down", "p_up"]].to_numpy()
                    np.testing.assert_allclose(p.sum(1), 1)
                    side = np.array([0, -1, 1])[p.argmax(1)]
                    np.testing.assert_array_equal(
                        np.where(p.max(1) >= d.threshold, side, 0), d.selective
                    )
                pieces.append(d[identity + outcomes + [k for k in models if k in d]])
        data = (
            pd.concat(pieces, ignore_index=True)
            .sort_values(identity)
            .reset_index(drop=True)
        )
        assert len(data) == 166650 and not data.duplicated(identity).any()
        assert (
            data.t + data.h <= pd.Timestamp("2026-12-31", tz="UTC").timestamp() // 60
        ).all()
        if reference is None:
            reference = data
        else:
            pd.testing.assert_frame_equal(
                reference, data[reference.columns], check_dtype=False
            )
        for row in table.itertuples():
            part = data[data.h == row.h]
            if row.market not in ("ALL", "Pooled"):
                part = part[part.market == row.market]
            side = part[row.model]
            assert side.isin([-1, 0, 1]).all()
            called = side != 0
            priced = called & part.funding.notna()
            gross = np.where(part.tie, -part.barrier, side * part.ret)
            net = (gross - 12 - side * part.funding)[priced]
            assert called.sum() == row.calls and len(net) == row.priced
            if row.calls:
                np.testing.assert_allclose(
                    (side[called] == part.y[called]).mean(), row.accuracy
                )
            if row.priced:
                np.testing.assert_allclose(net.mean(), row.net_bp, atol=1e-7)
        print("Repriced", phase, len(table), "models and controls", flush=True)


def holm(df, column="holm"):
    p = df.p.fillna(1).to_numpy()
    order = p.argsort()
    corrected = np.maximum.accumulate(p[order] * np.arange(len(p), 0, -1)).clip(max=1)
    np.testing.assert_allclose(df[column].to_numpy()[order], corrected, atol=1e-10)


def boundaries(f):
    assert len(f) == 538 and not f.duplicated(["market", "h", "test"]).any()
    assert (
        (f.fit_through < f.calibration)
        & (f.calibration < f.selection)
        & (f.selection < f.test)
        & (f.test <= "2026-12")
    ).all()
    for end, call in [
        ("fit_end", "cal_call"),
        ("cal_end", "selection_call"),
        ("selection_end", "first_test_call"),
        ("risk_last", "first_test_call"),
    ]:
        assert (f[call] - f[end] >= f.h).all(), end
    for r in f.itertuples():
        assert (
            r.scale == [1, 0.5, 0.75, 1.25, 1.5, 2][np.argmin(json.loads(r.cal_losses))]
        )
        assert (
            r.threshold
            == [1.01, 0.8, 0.7, 0.6, 0.55, 0.5, 0.45, 0.4, 0][
                np.argmax(json.loads(r.selection_totals))
            ]
        )


def reports():
    f = csv("5", "folds")
    boundaries(f)
    b = csv("5b", "folds")
    c = csv("5c", "checks")
    assert (b.select_call - b.fit_deadline >= b.h).all()
    assert (b.test_call - b.select_deadline >= b.h).all()
    keys = set(zip(f.market, f.h, f.test))
    for frame in [b, c[c.scored]]:
        assert (
            len(frame) == 538 and set(zip(frame.market, frame.h, frame.month)) == keys
        )
    a = csv("4", "folds")
    assert (a.first_call - a.latest_label >= a.h).all()
    for phase, columns, size in [
        ("4", ["shock_pass"], 192),
        ("5", ["future_shock", "alignment"], 574),
        ("5b", ["future_shock", "embargo"], 12),
        ("5c", ["shock", "price_check", "embargo"], 574),
    ]:
        checks = csv(phase, "checks")
        assert len(checks) == size and checks[columns].eq(True).all().all(), phase
    for phase, score, period, key, count in [
        ("4", "scores", "months", "rule", 64),
        ("5", "direction", "monthly", None, 15),
        ("5b", "results", "monthly", "model", 150),
        ("5c", "scores", "periods", "rule", 78),
    ]:
        scores = csv(phase, score)
        monthly = csv(phase, period)
        if "unit" in monthly:
            monthly = monthly[monthly.unit == "month"]
        cols = ["market", "h"] + ([key] if key else [])
        assert len(scores) == count and not scores.duplicated(cols).any()
        if phase != "5c":
            holm(scores)
        assert scores["pass_all" if phase in ("4", "5") else "all_five"].eq(False).all()
        total = "total_bp" if "total_bp" in monthly else "net"
        priced = "calls" if phase == "4" else "priced"
        grouped = monthly.groupby(cols)
        idx = pd.MultiIndex.from_frame(scores[cols])
        n = grouped[priced].sum().loc[idx].to_numpy()
        net = grouped[total].sum().loc[idx].to_numpy()
        np.testing.assert_array_equal(
            n, scores.events if phase == "4" else scores.priced
        )
        np.testing.assert_allclose(net, scores.net_bp.fillna(0) * n, atol=1e-6)
        np.testing.assert_array_equal(grouped.size().loc[idx], scores.months)
        positive = (
            monthly.assign(win=monthly[total] > 0).groupby(cols).win.sum().loc[idx]
        )
        np.testing.assert_array_equal(
            positive, scores.profitable if phase == "4" else scores.positive
        )
        print("Reconciled monthly scores", phase, count)
    reg = csv("5c", "cumulative_registry")
    assert set(reg.trial) == set(range(1, 229)) and len(reg) == 228
    holm(reg, "holm_5B_5C")
    risk = csv("5", "risk")
    holm(risk)
    np.testing.assert_allclose(risk.har_mae - risk.lgb_mae, risk.mae_gain)
    assert (
        len(risk) == 15
        and (
            risk.lower_error_supported
            == (
                (risk.gain_lo > 0)
                & (risk.holm <= 0.05)
                & (risk.history == "exploratory")
                & (risk.mae_gain > 0)
            )
        ).all()
    )


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization")
    for name, digest in RECEIPTS.items():
        if not name.endswith(".ipynb"):
            continue
        path = ROOT / name
        assert sha256(path.read_bytes()).hexdigest() == digest, name
        for cell in json.loads(path.read_bytes())["cells"]:
            source = "".join(cell["source"])
            if cell["cell_type"] == "code" and not source.startswith(("%", "!")):
                compile(source, str(path), "exec")
    subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", str(ROOT / "phase0")],
        check=True,
    )
    subprocess.run(
        [sys.executable, "-c", "import verify; verify.verify()"],
        cwd=ROOT / "phase0",
        stdout=subprocess.DEVNULL,
        check=True,
    )
    for phase in "123":
        subprocess.run(
            [sys.executable, str(ROOT / ("phase" + phase) / "verify.py")], check=True
        )
    reports()
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else DOWNLOADS
    archives(folder)
    predictions(folder)
    print("Historical archive checks passed")
