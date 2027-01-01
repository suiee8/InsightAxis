"""Audit saved results and export only historical chart fields. No study execution."""

import sys, hashlib, json, base64, io, zipfile
from pathlib import Path
import pandas as pd
import numpy as np

sys.path.insert(0, "../stageB")
from signals import NAMES, HOLDS, scan

out = Path("../../apps/web/public/replay")
out.mkdir(parents=True, exist_ok=True)
run = json.loads(Path("runtime.json").read_text())
cells = [
    "".join(c["source"])
    for c in json.loads(Path("InsightAxis-StageC.ipynb").read_text())["cells"]
]
sha = lambda b: hashlib.sha256(b).hexdigest()
assert sha(cells[0][cells[0].index('"""Stage B') :].encode()) == run["source"]
payload = base64.b64decode("".join(c.split('"""')[1] for c in cells[1:-2]))
assert sha(payload) == run["inputs"]
with zipfile.ZipFile(io.BytesIO(payload)) as z:
    for name in z.namelist():
        local = (
            Path(name)
            if name in ("PLAN.md", "registered.csv")
            else Path("local") / name
        )
        assert Path(name).name == name
        if not local.exists() and local.parent == Path("local"):
            local.parent.mkdir(exist_ok=True)
            local.write_bytes(z.read(name))
        assert local.read_bytes() == z.read(name)
reg = pd.read_csv("registry.csv")
prior = pd.read_csv("registered.csv")
scores = pd.read_csv("scores.csv")
e = pd.read_csv("events.csv")
assert reg.trial.tolist() == list(range(1, 856))
pd.testing.assert_frame_equal(
    reg[["trial", "rule", "scenario", "h"]], prior[["trial", "rule", "scenario", "h"]]
)
np.testing.assert_allclose(prior.p[:843], reg.p[:843])
ordered = reg.sort_values("p")
np.testing.assert_allclose(
    ordered.holm, (ordered.p * np.arange(855, 0, -1)).cummax().clip(upper=1)
)
assert not scores.passed.any() and len(scores) == 12
assert not (e.priced & ~e.accepted).any()
for _, g in e.groupby(["trial", "market"]):
    ready = 0
    for r in g.sort_values("end").itertuples():
        assert r.accepted == (r.end >= ready)
        if r.accepted:
            ready = r.exit_min
        if r.priced:
            gross = (
                (r.terminal / r.entry - 1) * 10000
                if r.timeout
                else np.sign(r.down_at - r.up_at) * 10000 * r.atr / r.entry
            )
            net = (
                (-10000 * r.atr / r.entry if r.tie else r.side * gross)
                - 12
                - r.side * r.fund
            )
            assert abs(net - r.net) < 1e-6
for r in scores.itertuples():
    a = e[(e.trial == r.trial) & e.market.isin(["BTCUSDT", "ETHUSDT"]) & e.accepted]
    assert len(a) == r.events and a.net.count() == r.priced
    if r.priced:
        np.testing.assert_allclose(
            [a.net.mean(), (a.net.dropna() > 0).mean()], [r.net_bp, r.win]
        )
    np.testing.assert_allclose(
        [r.p, r.holm], reg.loc[reg.trial == r.trial, ["p", "holm"]].values[0]
    )
    assert abs(r.p - (r.hits + 1) / 20001) < 1e-12
    gates = [
        r.lo > 0,
        r.overall_lo > 0 and r.matched_lo > 0 and r.random_lo > 0,
        r.positive >= 0.7 * r.months and r.ex_best > 0,
        r.holm <= 0.05,
        r.weeks >= r.required,
    ]
    assert gates == [r.g1, r.g2, r.g3, r.g4, r.g5] and all(gates) == r.passed
    print(
        r.trial,
        r.rule,
        r.events,
        r.priced,
        *[round(x, 2) for x in [100 * r.win, r.net_bp, r.lo, r.hi]],
        r.positive,
        r.weeks,
        r.required,
        r.required_1bp,
    )
data = pd.read_parquet("local/input.parquet")
points = pd.read_csv("../stageB/confirmed.csv")
states = pd.read_csv("../stageB/states.csv")


def rows(df):
    return json.loads(df.to_json(orient="values", double_precision=10))


for (s, w), d in data.groupby(["market", "width"]):
    w = int(w)
    assert d.end.max() == 29977920
    p = points[(points.market == s) & (points.minutes == w)]
    b = d.merge(
        states[(states.market == s) & (states.minutes == w)][
            ["end", "provisional_end", "provisional_price"]
        ],
        on="end",
        validate="1:1",
    )
    calls = e[(e.market == s) & (e.width == w)].merge(
        scores[["trial", "rule"]], on="trial", validate="m:1"
    )
    calls["k"] = calls.rule.map(NAMES.index)
    observed = {(r.end, r.k): (r.side, r.trigger) for r in calls.itertuples()}
    assert len(observed) == len(calls)
    for t, (state, found) in zip(d.end, scan(d, w)):
        if 26428320 <= t <= 29977920 - 60 - HOLDS[w]:
            for k, (side, level, _) in enumerate(found):
                if side:
                    np.testing.assert_allclose(observed.pop((t, k)), [side, level])
    assert not observed
    calls["stop"] = calls.entry - calls.side * calls.atr
    b["oiKnown"] = b.oi.notna()
    bundle = dict(
        market=s,
        width=w,
        bars=rows(
            b[b.n == w][
                "end o h l c segment provisional_end provisional_price atr oiKnown".split()
            ]
        ),
        points=rows(p[["extreme_end", "confirmed", "price", "segment"]]),
        events=rows(
            calls[calls.accepted].sort_values("end")[
                ["end", "k", "trigger", "stop", "exit_min", "net", "side"]
            ]
        ),
    )
    (out / f"{s}-{w}.json").write_text(
        json.dumps(bundle, separators=(",", ":"), allow_nan=False)
    )
print(
    "Verified",
    len(e),
    "raw signals,",
    e.accepted.sum(),
    "accepted,",
    e.priced.sum(),
    "priced",
)

(out / "scores.csv").write_bytes(Path("scores.csv").read_bytes())
