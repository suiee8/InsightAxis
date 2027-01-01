from register import *
import json, hashlib, zipfile

a = pd.read_csv("scores.csv")
m = pd.read_csv("monthly.csv")
q = pd.read_csv("decay.csv")
keys = ["rule", "market", "h", "scenario"]
a = a.merge(
    m.assign(active=m.priced.gt(0)).groupby(keys).active.sum().reset_index(),
    validate="1:1",
)
a["required_months"] = (7 * a.months + 9) // 10
a["possible"] = a.active >= a.required_months
a[keys + ["active", "positive", "months", "required_months", "possible"]].to_csv(
    "activity.csv", index=False
)
p = a[a.market.eq("Pooled")]
assert not a.all_five.any() and not q.holm_843.le(0.05).any()
assert len(p[p.net_bp.gt(0)]) == 4 and not p[p.net_bp.gt(0)].possible.any()
labels = dict(
    flow="Spot vs futures",
    venue="Cross-exchange",
    imbalance="Book imbalance",
    liquidity="Displayed depth",
)
out = """# Phase 5H | Does the signal fade, or depend on the market?

**No trading rule passed.** All 54 original comparisons reproduced Phase 5G. The 54 older-input comparisons and 216 regime comparisons also failed all five gates. Thirteen of the 324 evaluations generated no priced trades. A further 54 timing diagnostics tested whether price movement faded before entry. None survived Holm correction.

[Protocol](PROTOCOL.md) | [Timing](decay.csv) | [Trading scores](scores.csv) | [Month feasibility](activity.csv) | [Monthly results](monthly.csv) | [Controls](comparisons.csv) | [Registry](registry.csv)

## Timing study

These are pooled direction-adjusted gross log movements in basis points per hour. Notice covers the hour immediately before entry. First covers the first hour after entry. Hold averages over the whole horizon. The gap is notice minus first. All three use the same calls within a row. The notice window was never traded. These open-to-close moves exclude fees, barriers and funding and differ from the trading results.

| Source | Hold | Paired | Notice | First | Hold mean | Gap | 95% gap interval |
|---|---:|---:|---:|---:|---:|---:|---:|
"""
for r in q[q.market == "Pooled"].itertuples():
    out += f"| {labels[r.rule]} | {r.h // 60}h | {r.paired:,} | {r.notice:+.2f} | {r.first:+.2f} | {r.hold:+.2f} | {r.gap:+.2f} | {r.gap_lo:+.2f} to {r.gap_hi:+.2f} |\n"
out += """
Every pooled gap interval includes zero. The data do not establish that the notice requirement consumed an edge. The separate trading test aged the source by one additional hour with the original entry and call times. This changes which calls fire. Its returns are not a paired estimate of decay. Only daily cross-exchange was positive when aged, at +9.93 bp over 69 trades with a 95% interval of -52.11 to +69.23.

## Regime study

Each filter acts on the original signal alone. The following table gives net bp per priced trade at 12 bp round trip plus signed funding. Volatility is relative to the market's recent history. The trend measure uses the prior day's net movement relative to total absolute movement. Both are computed using hours ending at least one hour before the call.

| Source | Hold | Original | Aged | Low range | Low trend | High range | High trend |
|---|---:|---:|---:|---:|---:|---:|---:|
"""
for (s, h), d in p.groupby(["rule", "h"], sort=False):
    vals = d.set_index("scenario").net_bp
    out += (
        f"| {labels[s]} | {h // 60}h | "
        + " | ".join(f"{vals[k]:+.2f}" for k in ["original", "aged"] + states)
        + " |\n"
    )
out += """
## Why the positive pooled results failed

| Daily rule | Trades | Net bp | 95% interval | Active months | Profitable months | Occupied weeks | Required observations |
|---|---:|---:|---:|---:|---:|---:|---:|
"""
for r in p[p.net_bp > 0].itertuples():
    out += f"| {labels[r.rule]} {r.scenario.replace('_', ' ')} | {r.priced} | {r.net_bp:+.2f} | {r.lo:+.2f} to {r.hi:+.2f} | {r.active}/{r.months} | {r.positive}/{r.months} | {r.weeks} | {r.required_observed:,.0f} |\n"
out += """
All four needed 57 positive months. The best pooled average, daily flow in low-volatility trends, had just 29 active months. BTC contributed 21 trades averaging +22.23 bp and ETH contributed 17 averaging +52.52 bp. Both intervals cross zero. The highest individual average, +105.98 bp for daily silver cross-exchange in low-volatility ranges, came from one trade. Ranking these results after inspection does not validate them.

## Validation and limits

- All five gates recorded zero passes. Mean net and its lower 95% bound must be positive. Lower margins must beat the best of 12 controls including frozen 5E and cash on matched calls and all opportunities. At least 70% of months must be positive including silence, with positive total after dropping the best month. Holm significance must reach 5%. Occupied weeks proxy independent observations for 80% power. Scores include +1 bp requirements.
- We used 3,000 paired circular seven-day resamples and 19,999 synchronized within-month weekly permutations per test. Each timing test compares the observed signed difference against permuted hourly differences. No threshold search. The 843-entry registry includes 423 prior slots and 420 new ones. The 42 missing metal spot slots remain at p = 1. All new adjusted p-values were 1. Pooled rows reuse the underlying market observations.
- BTC and ETH have matched spot data. Other rules also include the shorter gold and silver histories. Depth measures displayed liquidity only. Historical archive availability cannot establish exact release times. [Phase 5G audit](../phase5g/AUDIT.md) documents source gaps. Liquidations were outside this study. No new live or sealed data were used. Research ends on December 30, 2026 UTC.
- Verification checks input hashes, future perturbations at sample cutoffs, disjoint states, hourly timing, frozen replays, cost arithmetic, pooling, monthly totals, Holm correction and all five decisions. Undefined sparse intervals cannot pass.

## Proposed Phase 5I

Screen for monthly feasibility before another outcome study. Compare one fixed, continuously active daily BTC/ETH rule that uses regime as a forecast input with the same rule without regime. Define features, training windows and cost hurdle before scoring. Keep the 60-minute notice, all controls and five gates. Reused history remains exploratory. Phase 6 stays closed.

## Reproduction

Run in research/phase5h with the parent Python dependencies and the verified Phase 5G local hourly archives, features and Phase 5F panels. The bundle contains aggregate outputs and scripts. Sibling project code and local inputs are required. Preserve registration.csv and the protocol. The notebook runs the same commands.

~~~text
python prepare.py
python evaluate.py
python verify.py
python package_results.py
~~~
"""
Path("REPORT.md").write_text(out, encoding="utf8")
cells = [
    dict(
        id="intro",
        cell_type="markdown",
        metadata={},
        source=[
            "# Phase 5H\n",
            "Run in research/phase5h after restoring the local prerequisites in REPORT.md.",
        ],
    )
]
for i, src in enumerate(
    [
        "import subprocess,sys\nfrom pathlib import Path\nassert Path('registration.csv').exists()\ndef run(script): subprocess.run([sys.executable,script+'.py'],check=True)\nrun('prepare')",
        "run('evaluate')",
        "run('verify')",
        "import pandas as pd\npd.read_csv('decay.csv').query(\"market=='Pooled'\")",
        "pd.read_csv('scores.csv').query(\"market=='Pooled'\").pivot(index=['rule','h'],columns='scenario',values='net_bp')",
    ]
):
    compile(src, "cell", "exec")
    cells.append(
        dict(
            id=f"step-{i}",
            cell_type="code",
            metadata={},
            source=src.splitlines(True),
            execution_count=None,
            outputs=[],
        )
    )
Path("InsightAxis-Phase5H.ipynb").write_text(
    json.dumps(
        dict(
            nbformat=4,
            nbformat_minor=5,
            cells=cells,
            metadata=dict(
                kernelspec=dict(
                    name="python3", display_name="Python 3", language="python"
                )
            ),
        ),
        indent=1,
    )
)
files = sorted(
    p
    for p in Path(".").iterdir()
    if p.suffix in [".py", ".ipynb", ".md", ".csv"] or p.name == "dependencies.json"
)
Path("manifest.json").write_text(
    json.dumps(
        {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}, indent=2
    )
)
with zipfile.ZipFile("InsightAxis-Phase5H.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for p in files + [Path("manifest.json")]:
        z.write(p)
with zipfile.ZipFile("InsightAxis-Phase5H.zip") as z:
    assert z.testzip() is None
    for k, v in json.loads(z.read("manifest.json")).items():
        assert hashlib.sha256(z.read(k)).hexdigest() == v
    print("Verified bundle", len(z.namelist()))
