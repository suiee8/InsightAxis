"""Setup selection is feature-only. Outcomes enter only after the selection step."""

from . import training as lgb
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from .execution import select
from .validation import purged_kfold, uniqueness

COLUMNS = [
    "side",
    "median",
    "width",
    "swing_probability",
    "alignment",
    "confidence",
    "trend",
    "er",
    "adx",
    "hurst",
    "vol_rank",
    "sigma",
    "reversal",
    "distance",
    "stage",
    "wave_alignment",
]


def candidates(rows, q, swing):
    result = []
    macro = [c for c in rows if c.endswith("_trend")]
    for index, (r, forecast, p) in enumerate(zip(rows.itertuples(), q, swing, strict=True)):
        if r.regime not in ("trend", "range"):
            continue
        median = forecast[-1, 2]
        side = int(np.sign(median))
        if not side:
            continue
        alignment = np.mean([side * rows[c].iat[index] for c in macro]) if macro else 0.0
        # Require a trend, a confirmed reversal or a range extreme pointing back inward.
        if r.regime == "trend":
            if side != r.trend or alignment < 0 or r.pattern_dir == -side:
                continue
        elif not (r.pattern_dir == side or (side * r.rsi < -0.30 and side * r.innovation < -0.5)):
            continue
        result.append(
            dict(
                asset=r.asset,
                i=r.i,
                regime=r.regime,
                side=side,
                median=side * median,
                width=forecast[-1, 4] - forecast[-1, 0],
                swing_probability=p,
                alignment=alignment,
                confidence=r.confidence,
                trend=r.trend,
                er=r.er,
                adx=r.adx,
                hurst=r.hurst,
                vol_rank=r.vol_rank,
                sigma=r.sigma,
                reversal=int(r.pattern_dir == side),
                distance=r.distance,
                stage=r.stage,
                wave_alignment=side * r.wave_dir,
            )
        )
    return pd.DataFrame(result)


def weights(events):
    w = np.zeros(len(events))
    for indices in events.groupby("asset").indices.values():
        group = events.iloc[indices]
        w[indices] = uniqueness(group.i + 1, group.exit)
    return w / w.mean()


class Meta:
    def __init__(self):
        self.tree = lgb.LGBMClassifier(
            n_estimators=70,
            num_leaves=7,
            learning_rate=0.05,
            reg_lambda=3.0,
            reg_alpha=0.2,
            min_child_samples=20,
            n_jobs=1,
            random_state=17,
            verbosity=-1,
        )
        self.platt = LogisticRegression(alpha=2.0)
        self.threshold = 1.0
        self.ready = False

    def raw(self, x):
        return self.tree.predict(x[COLUMNS], raw_score=True).reshape(-1, 1)

    def probability(self, x):
        if not self.ready or x.empty:
            return np.zeros(len(x))
        return self.platt.predict_proba(self.raw(x))[:, 1]

    def fit(self, train, cal, tune, policy):
        self.ready = False
        self.threshold = 1.0
        if any(x.empty or x.hit.nunique() < 2 for x in (train, cal, tune)):
            return self
        self.tree.fit(train[COLUMNS], train.hit, sample_weight=weights(train))
        self.platt.fit(self.raw(cal), cal.hit, sample_weight=weights(cal))
        self.ready = True
        tune = tune.assign(probability=self.probability(tune))
        # Tune on a separate chronological tail using non-overlapping net trades.
        best = 0.0
        for threshold in (0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65):
            returns = np.asarray([t["ret"] for t in select(tune, threshold, policy)])
            if len(returns) < 10:
                continue
            score = returns.mean() * np.sqrt(len(returns)) / (returns.std() + 1e-9)
            if score > best:
                best, self.threshold = score, threshold
        return self


def diagnostic(events, clocks, embargo, k=3):
    """Raw classifier Brier scores on purged folds of the meta-training block only."""
    if events.empty:
        return []
    start = np.array([clocks[r.asset][r.i] for r in events.itertuples()])
    end = np.array([clocks[r.asset][r.exit] for r in events.itertuples()])
    if len(np.unique(start)) < k:
        return []
    scores = []
    for fit, hold in purged_kfold(start, end, k, embargo):
        train, test = events.iloc[fit], events.iloc[hold]
        if train.hit.nunique() < 2:
            continue
        tree = Meta().tree.fit(train[COLUMNS], train.hit, sample_weight=weights(train))
        error = tree.predict_proba(test[COLUMNS])[:, 1] - test.hit.to_numpy()
        scores.append(dict(train=len(train), test=len(test), brier=float(np.mean(error**2))))
    return scores
