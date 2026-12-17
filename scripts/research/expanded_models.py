"""Annual refits with a separate six-month calibration set and a one-day embargo."""

import io
import json
from datetime import date

import numpy as np
from expanded_execution import (
    AMBIGUOUS,
    END_TIME,
    ENTRY_TIME,
    GAP,
    NET,
    PANELS,
    RISK,
    STRESS,
    UNCERTAIN,
)
from expanded_history import CRYPTO, METALS, OUT, UNTIL, digest
from expanded_inputs import RECENT, TF, years
from insightaxis_api.ledger.learning_calibration import fit_logistic, sigmoid
from quant_archive import DAY, epoch

PREDICTIONS = OUT / "predictions"
TEST_YEARS = tuple(range(2020, 2027))


def read_panel(feed, symbol, tf, year, keys=None):
    if year not in years(feed) or symbol not in CRYPTO + METALS or tf not in TF:
        raise ValueError("Bad panel")
    index = json.loads((PANELS / f"{feed}-{symbol}.json").read_bytes())
    key = f"{feed}-{symbol}-{tf}-{year}"
    raw = (PANELS / (key + ".npz")).read_bytes()
    if digest(raw) != index[key]:
        raise ValueError("Panel changed")
    with np.load(io.BytesIO(raw), allow_pickle=False) as data:
        group = {k: data[k] for k in (keys or data.files)}
    return group, index[key]


def learnable(panel, side):
    result = panel[side]
    # Only the training sample drops uncertain outcomes. Tests must pay for them.
    ok = (
        panel["active"]
        & (result[:, ENTRY_TIME] > 0)
        & (result[:, AMBIGUOUS] == 0)
        & (result[:, GAP] == 0)
        & (result[:, UNCERTAIN] == 0)
    )
    return {
        "t": panel["t"][ok],
        "mature": np.maximum(panel["ready"][ok], result[ok, END_TIME]),
        "x": panel["x"][ok],
        "y": np.clip(result[ok, STRESS] / RISK, -3, 3),
        "win": (result[ok, NET] > 0).astype(float),
    }


def stack(groups):
    return {k: np.concatenate([g[k] for g in groups]) for k in groups[0]}


def folds(data, cutoff):
    split = cutoff - 180 * DAY
    train = data["mature"] < split - DAY
    calibrate = (data["t"] >= split) & (data["mature"] < cutoff - DAY)
    if (train & calibrate).any() or train.sum() < 250 or calibrate.sum() < 50:
        raise ValueError("Insufficient or overlapping labels")
    return train, calibrate


def calibrate(predictions, y, win, raw):
    # Calibrate separately for probability of a net gain and expected stressed return.
    center = predictions.mean()
    scale = max(1e-6, predictions.std())
    z = (predictions - center) / scale
    score = np.clip((raw - center) / scale, -5, 5)
    a, b = fit_logistic(z[:, None], win, 10.0)
    slope = float(z @ (y - y.mean()) / (z @ z + 20))
    valid = bool(b > 0 and slope > 0 and 0 < win.mean() < 1)
    prob = sigmoid(a + b * score) if valid else np.full(len(raw), win.mean())
    value = y.mean() + slope * score if valid else np.full(len(raw), y.mean())
    return np.column_stack((value, prob, np.full(len(raw), int(valid)))), {
        "valid": valid,
        "intercept": float(a),
        "slope": float(b),
        "stress_slope": slope,
        "calibration_mean_stress_r": float(y.mean()),
        "calibration_win_rate": float(win.mean()),
    }


def train(data, cutoff, destination, tree=True):
    train_mask, cal = folds(data, cutoff)
    x = data["x"][train_mask]
    y = data["y"][train_mask]
    mu = x.mean(axis=0)
    sd = np.maximum(x.std(axis=0), 1e-6)
    x = np.clip((x - mu) / sd, -5, 5)
    evaluation = np.clip((np.vstack([data["x"][cal], destination]) - mu) / sd, -5, 5)
    count = int(cal.sum())
    info = {
        "train": len(x),
        "calibration": count,
        "cutoff": int(cutoff),
        "first_decision": int(data["t"][train_mask].min()),
        "last_train_outcome": int(data["mature"][train_mask].max()),
        "first_calibration_decision": int(data["t"][cal].min()),
        "last_calibration_outcome": int(data["mature"][cal].max()),
    }
    beta = np.linalg.solve(
        x.T @ x + np.eye(x.shape[1]) * (0.01 * len(y)), x.T @ (y - y.mean())
    )
    raw = {"ridge": y.mean() + evaluation @ beta}
    if tree:
        from sklearn.ensemble import HistGradientBoostingRegressor

        model = HistGradientBoostingRegressor(
            learning_rate=0.06,
            max_iter=60,
            max_leaf_nodes=7,
            max_depth=3,
            min_samples_leaf=max(50, len(x) // 500),
            l2_regularization=10.0,
            max_bins=64,
            early_stopping=False,
            random_state=104729,
        )
        model.fit(x, y)
        raw["boost"] = model.predict(evaluation)
    scores = {}
    for k, p in raw.items():
        scores[k], info[k] = calibrate(
            p[:count], data["y"][cal], data["win"][cal], p[count:]
        )
    return scores, info


def fit_scope(symbol, tf):
    """Persist only out-of-sample scores. Unqualified weights are never installed."""
    metal = symbol in METALS
    base = "dukascopy" if metal else "binance"
    PREDICTIONS.mkdir(exist_ok=True, parents=True)
    audit = {}
    for side in ("long", "short") if metal else ("long",):
        blocks = []
        panels = {}
        for feed in ("oanda", base) if metal else (base,):
            for year in years(feed):
                data, sha = read_panel(
                    feed, symbol, tf, year, ["t", "active", "ready", "x", side]
                )
                blocks.append(learnable(data, side))
                panels[str(year)] = sha
        samples = stack(blocks)
        del blocks
        if not (np.diff(samples["t"]) > 0).all():
            raise ValueError("Duplicate or unordered training examples")
        for year in TEST_YEARS:
            group, sha = read_panel(
                RECENT if year == 2026 else base, symbol, tf, year, ["t", "x"]
            )
            cutoff = epoch(UNTIL if year == 2026 else date(year, 1, 1))
            if len(group["t"]) == 0 or min(group["t"]) < cutoff:
                raise ValueError("Prediction before model fit")
            scores, proof = train(samples, cutoff, group["x"])
            if metal:
                only = samples["t"] >= epoch(date(2016, 1, 1))
                smaller, proof["short_history"] = train(
                    {k: v[only] for k, v in samples.items()},
                    cutoff,
                    group["x"],
                    tree=False,
                )
                scores["dukascopy"] = smaller["ridge"]
            key = f"{symbol}-{tf}-{side}-{year}"
            path = PREDICTIONS / (key + ".npz")
            np.savez_compressed(path, t=group["t"], **scores)
            audit[key] = proof | {
                "panel": sha,
                "sha256": digest(path.read_bytes()),
                "history": {y: h for y, h in panels.items() if int(y) < year},
            }
            print(
                key, proof["train"], proof["calibration"], len(group["t"]), flush=True
            )
        del samples
    (PREDICTIONS / f"{symbol}-{tf}.json").write_text(
        json.dumps(audit, indent=2, allow_nan=False)
    )


if __name__ == "__main__":
    import argparse

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("markets", choices=["metals", "crypto"])
    cli.add_argument("--timeframe", choices=TF)
    args = cli.parse_args()
    for s in METALS if args.markets == "metals" else CRYPTO:
        for tf in reversed(TF if s in METALS else TF[1:]):
            if args.timeframe in [None, tf]:
                fit_scope(s, tf)
