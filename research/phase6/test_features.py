"""Synthetic fixtures only. Exercise archived definitions without notebook side effects."""
import ast
import json
from pathlib import Path
import unittest

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
keys = ["t", "h", "call_utc_min"] + [f"x{i}" for i in range(6, 16)]
BITS = np.zeros((1, 5))  # unused return signs
group_id = range(31)
events = np.array([], dtype=int)


def load_functions(source, names):
    for node in ast.parse(source).body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            exec(compile(ast.Module([node], []), "archived", "exec"), globals())


load_functions((ROOT / "phase3/features3.py").read_text(), {"design", "prior"})
notebook = json.loads(next((ROOT / "phase5c").glob("*.ipynb")).read_bytes())
load_functions("".join(notebook["cells"][6]["source"]), {"bars", "hourly", "decisions"})


class Features(unittest.TestCase):
    def setUp(self):
        self.g = pd.DataFrame(dict(volume=100., buy=40., trades=1., funding=0.,
                                   premium=.0002), index=range(1200))
        self.g.loc[939, "funding"] = .0002
        self.g.loc[940:, ["premium", "funding"]] = -.01
        self.g.loc[940:999, "trades"] = 2.
        self.m = pd.DataFrame(dict(observed=[900, 980], known=[1000, 1001],
                                   oi=[-.02, .02], ratio=[1.2, 1.3]))

    def features(self):
        z = pd.DataFrame(dict(t=[1060], h=[60], code=[0]))
        return design("BTCUSDT", z, self.g, self.m, [])[0, 6:16]

    def test_delays_units_and_missingness(self):
        x = self.features()
        self.assertEqual(x.dtype, np.float32)
        np.testing.assert_allclose(x, [-.6, np.log(121/66), 1, 1, 1, .4, 1, -.2, 1.2, 1])
        self.g.loc[1000:, :] = 1e8
        np.testing.assert_array_equal(self.features(), x)
        self.g.loc[939, ["funding", "premium"]] = np.nan
        self.g.loc[999, "buy"] = np.nan
        self.m["known"] += 1
        np.testing.assert_array_equal(self.features()[[0,2,3,4,5,6,7,8,9]], 0)
        self.assertEqual(prior(self.m, np.array([980+4320,981+4320]), 3,
                               ["oi","ratio"])[:,2].tolist(), [1,0])

    def test_actual_cutoffs(self):
        u = pd.DataFrame(dict(sd=.01, r=-.03, drift=.1, eff=.5, z=0., ratio=1.,
                              breakout=0, vol=1.), index=[1000])
        for sign in [-1, 1]:
            for buy, bp in [(39,1.99),(40,2),(41,2.01)]:
                self.g["buy"] = buy
                self.g.loc[939, "funding"] = sign*bp/10000
                self.g.loc[:939, "premium"] = sign*bp/10000
                d = pd.DataFrame([self.features()], columns=keys[3:])
                d = d.assign(t=1060,h=60,call_utc_min=1000)[keys]
                a = decisions(d, u, "BTCUSDT").iloc[0]
                self.assertEqual(a.Unwind, int(buy<40))
                self.assertEqual(a.Crowding, -sign if bp>=2 else 0)

    def test_closed_hours(self):
        g = pd.DataFrame(dict(open=1.,close=2.,high=3.,low=.5,active=1),index=range(179))
        g.loc[60,"active"] = 0
        a = bars(g)
        self.assertEqual(a.index.tolist(), [60,120,180])
        self.assertEqual(a.c.iloc[0],2)
        self.assertTrue(a.c.iloc[1:].isna().all())

    def test_price_windows(self):
        r = np.random.default_rng(6).normal(0,.01,169)
        g = pd.DataFrame(dict(o=1.,c=np.exp(r),high=1.1,low=.9))
        g.loc[167,"c"] = np.exp(.2)
        r[167] = .2
        a = hourly(g, g.assign(c=1.)).iloc[167]
        sd = lambda x: np.std(x, ddof=1)
        p = r[143:167]
        vals = [.2,sd(p),sum(p),sum(p)/sum(abs(p)),
                (np.exp(.2)-np.exp(p).mean())/sd(np.exp(p)),
                sd(p[-12:])/sd(r[107:155]),1,sd(r[138:168])/sd(r[:168]),
                sum(r[164:168]),sd(r[44:164].reshape(30,4).sum(1))]
        np.testing.assert_allclose(a.to_numpy(), vals)
        pd.testing.assert_series_equal(a, hourly(g.iloc[:168],g.assign(c=1.)).iloc[-1])


if __name__ == "__main__":
    unittest.main()
