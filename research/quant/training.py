"""Optional historical fits only. No model import, warm start or contribution API."""

import os


class _Fit:
    def __init__(
        self,
        *,
        n_estimators,
        learning_rate,
        num_leaves,
        min_child_samples,
        reg_lambda,
        reg_alpha,
        n_jobs,
        random_state,
        verbosity,
    ):
        self.params = dict(
            n_estimators=n_estimators,
            learning_rate=learning_rate,
            num_leaves=num_leaves,
            min_child_samples=min_child_samples,
            reg_lambda=reg_lambda,
            reg_alpha=reg_alpha,
            n_jobs=n_jobs,
            random_state=random_state,
            verbosity=verbosity,
        )

    def fit(self, rows, labels, *, sample_weight=None):
        if os.environ.get("INSIGHTAXIS_OFFLINE_REFIT") != "1":
            raise RuntimeError(
                "Historical training requires explicit opt-in. See research/quant/README.md"
            )
        if not hasattr(rows, "columns"):
            raise TypeError("expected in-memory training rows")
        import lightgbm as lgb

        if lgb.__version__ != "4.7.0":
            raise RuntimeError("Unexpected historical training version")
        estimator = (
            lgb.LGBMClassifier
            if isinstance(self, LGBMClassifier)
            else lgb.LGBMRegressor
        )
        self._model = estimator(**self.params)
        self._model.fit(rows, labels, sample_weight=sample_weight)
        return self

    def predict(self, rows, *, raw_score=False):
        return self._model.predict(rows, raw_score=raw_score)

    def model_to_string(self):
        return self._model.booster_.model_to_string()

    def save_model(self, path):
        self._model.booster_.save_model(path)


class LGBMClassifier(_Fit):
    def predict_proba(self, rows):
        return self._model.predict_proba(rows)


class LGBMRegressor(_Fit):
    pass
