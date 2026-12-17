"""Offline comparison of boosted trees against the recorded metals ridge baseline."""

import json
from importlib.metadata import version

import numpy as np
from dukascopy_history import CACHE, METALS, digest
from metals_features import OUT, choose, features, improves, load_inputs
from metals_transfer import DAY, WEEK, bootstrap, fit, metrics, predict

RESULTS = CACHE / "boosting"
GROUPS = ("session", "volatility", "relative", "dollar", "yield")
PARAMS = {
    "n_estimators": 80,
    "max_depth": 3,
    "learning_rate": 0.05,
    "random_state": 104729,
    "n_jobs": 2,
    "reg_lambda": 1.0,
}
COUNT = 3 * WEEK + DAY


def matrix(blocks):
    base = blocks["baseline"]
    extras = []
    for group in GROUPS:
        block = blocks[group]
        if not np.array_equal(base, block[:, [0, 1, 2, 3, 4, -1]]):
            raise ValueError("Mismatched feature rows")
        extras.append(block[:, 5:-1])
    rows = np.column_stack([base[:, :5], *extras, base[:, -1]])
    if not np.isfinite(rows).all():
        raise ValueError("Invalid input")
    return rows


def estimators():
    from lightgbm import LGBMRegressor
    from xgboost import XGBRegressor

    return {
        "xgboost": XGBRegressor(
            **PARAMS,
            tree_method="hist",
            objective="reg:squarederror",
            min_child_weight=20,
        ),
        "lightgbm": LGBMRegressor(
            **PARAMS,
            num_leaves=8,
            min_child_weight=20,
            deterministic=True,
            force_col_wise=True,
            verbosity=-1,
        ),
    }


def folds(n):
    first = n - COUNT
    if first <= WEEK:
        raise ValueError("Insufficient history")
    for i in range(3):
        start = first + i * WEEK
        yield slice(0, start - WEEK), slice(start, start + WEEK if i < 2 else n)


def train(local, history):
    rows = np.vstack([local, history])
    weights = np.repeat(
        [0.5, len(local) / (2 * len(history))], [len(local), len(history)]
    )
    models = estimators()
    for model in models.values():
        model.fit(rows[:, :-1], rows[:, -1], sample_weight=weights)
    return models


def score(y, predictions):
    scores = {}
    for key, section in {
        "selection": slice(0, 2 * WEEK),
        "confirmation": slice(2 * WEEK, None),
        "all": slice(None),
    }.items():
        scores[key] = {
            name: metrics(y[section], p[section]) for name, p in predictions.items()
        }
    candidate = choose(scores["selection"])
    retained = None
    tail = slice(2 * WEEK, None)
    intervals = {
        name: bootstrap(y[tail], predictions["baseline"][tail], p[tail])
        for name, p in predictions.items()
        if name != "baseline"
    }
    if candidate and improves(scores["confirmation"], candidate):
        bounds = intervals[candidate]["direction_delta_pp"]
        if bounds and bounds[0] > 0:
            retained = candidate
    return {
        "scores": scores,
        "selected": candidate,
        "retained": retained,
        "confirmation_intervals": intervals,
        "moving": int(np.count_nonzero(y)),
        "up": int((y > 0).sum()),
        "no_change_mae_bp": float(100 * np.mean(abs(y))),
    }


def compare(local, history, ts, reference):
    y = local[-COUNT:, -1]
    if not np.array_equal(ts, reference[:, 0]) or not np.allclose(
        y, reference[:, 1], rtol=0, atol=1e-13
    ):
        raise ValueError("Different targets from feature study")
    parts = {"baseline": [], "xgboost": [], "lightgbm": []}
    for training, test in folds(len(local)):
        sample = local[training]
        x = local[test, :-1]
        ridge = fit(sample[:, [0, 1, 2, 3, 4, -1]], history[:, [0, 1, 2, 3, 4, -1]])
        parts["baseline"].append(predict(ridge, x[:, :5]))
        models = train(sample, history)
        parts["xgboost"].append(models["xgboost"].predict(x))
        parts["lightgbm"].append(models["lightgbm"].booster_.predict(x, num_threads=2))
    predictions = {name: np.concatenate(p).astype(float) for name, p in parts.items()}
    if not np.allclose(predictions["baseline"], reference[:, 2], rtol=0, atol=1e-13):
        raise ValueError("Baseline drift")
    if not all(np.isfinite(p).all() for p in predictions.values()):
        raise ValueError("Invalid predictions")
    return (
        score(y, predictions),
        np.column_stack([ts, y, *predictions.values()]),
        models,
    )


def main():
    RESULTS.mkdir(exist_ok=True)
    log, history, recent, old, new = load_inputs()
    raw = (OUT / "report.json").read_bytes()
    previous = json.loads(raw)
    if previous["sources"] != log:
        raise ValueError("Different data from feature study")
    report = {
        "features": GROUPS,
        "parameters": PARAMS,
        "source_report": digest(raw),
        "versions": {
            p: version(p) for p in ("numpy", "xgboost", "lightgbm", "scikit-learn")
        },
        "markets": {},
    }
    for s, peer in zip(METALS, reversed(METALS), strict=True):
        reference = OUT / (s + ".csv")
        if digest(reference.read_bytes()) != previous["markets"][s]["predictions"]:
            raise ValueError("Changed reference predictions")
        local = matrix(features(recent[s], recent[peer], new))
        spot = matrix(features(history[s], history[peer], old))
        result, values, models = compare(
            local,
            spot,
            recent[s][0][-COUNT:],
            np.loadtxt(reference, delimiter=",", skiprows=1),
        )
        path = RESULTS / (s + ".csv")
        np.savetxt(
            path,
            values,
            delimiter=",",
            header="bar_open_ms,actual,baseline,xgboost,lightgbm",
            comments="",
            fmt="%.16g",
        )
        winner = result["retained"]
        if winner:
            model_path = RESULTS / f"{s}-{winner}.json"
            if winner == "xgboost":
                models[winner].save_model(model_path)
            else:
                model_path = model_path.with_suffix(".txt")
                models[winner].booster_.save_model(str(model_path))
            result["model_sha256"] = digest(model_path.read_bytes())
        report["markets"][s] = result | {"predictions": digest(path.read_bytes())}
        print(s, result, flush=True)
    (RESULTS / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
