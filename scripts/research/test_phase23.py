import numpy as np
import pytest
from model_fits import garch, ou, hmm_fit, filtered, classifier
from model_metrics import fit_end, DAY, holm


def test_volatility_and_ratio():
    rng = np.random.default_rng(1234)
    v = 1
    r = []
    ratio = [0.0]
    for e, u in rng.normal(size=(6000, 2)):
        r.append(e * np.sqrt(v))
        v = 0.08 + 0.13 * r[-1] ** 2 + 0.79 * v
        ratio.append(0.9 * ratio[-1] + u)
    x = np.array(r)
    pred, p = garch(x[:5900], x[5900:])
    assert abs(p - 0.92) < 0.05
    np.testing.assert_allclose(pred[:11], garch(x[:5900], x[5900:5910])[0])
    _, b, half = ou(np.array(ratio))
    assert abs(b - 0.9) < 0.02 and abs(half - 6.58) < 1.5


def test_hmm_prefix():
    rng = np.random.default_rng(72)
    states = (rng.random(4000) < 0.04).cumsum() % 2
    x = rng.normal(size=(4000, 2)) * 0.45 + states[:, None] * [1, 3]
    params = hmm_fit(x[:3000], 2)
    np.testing.assert_allclose(params[2][:, 1], [0, 3], atol=0.12)
    np.testing.assert_allclose(params[1].diagonal(), 0.96, atol=0.025)

    def post(n):
        return np.array([p for _, p in filtered(params, x[3000 : 3000 + n])])

    np.testing.assert_array_equal(post(100), post(1000)[:100])
    assert np.mean(post(1000).argmax(1) == states[3000:]) > 0.97


@pytest.mark.parametrize("mode", ["logistic", "boost"])
def test_calibration(mode):
    rng = np.random.default_rng(66)
    x = rng.uniform(-2, 2, (12000, 2))
    p = 1 / (1 + np.exp(x[:, 0] - x[:, 1]))
    y = (rng.random(len(p)) < p).astype(float)
    q = classifier(
        x[:6000],
        y[:6000],
        x[6000:9000],
        y[6000:9000],
        np.clip(x[9000:], -1.99, 1.99),
        mode,
    )
    assert np.mean((q - y[9000:]) ** 2) < 0.21
    for i in range(5):
        take = (q * 5).astype(int) == i
        assert take.sum() > 100 and abs(q[take].mean() - y[9000:][take].mean()) < 0.08


def test_embargo():
    for i in range(10, 99):
        assert fit_end(np.arange(120) * DAY, i * DAY) == i - 6
    assert holm({"a": 0.02, "b": 0.025, "c": 1})["b"] == 0.06
