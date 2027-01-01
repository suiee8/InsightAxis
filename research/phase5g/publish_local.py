from pathlib import Path
import json, hashlib, zipfile
import pandas as pd

s = pd.read_csv("scores.csv")
m = pd.read_csv("monthly.csv")
m["free"] = m.net + 12 * m.priced
q = (
    m.groupby(["rule", "h", "market"])
    .free.agg(
        positive_free=lambda x: (x > 0).sum(),
        total_free="sum",
        without_best=lambda x: x.sum() - x.max(),
    )
    .reset_index()
)
s = s.merge(q, validate="1:1")
s["mean_free"] = s.net_bp + 12
s[
    ["rule", "h", "market", "mean_free", "positive_free", "months", "without_best"]
].to_csv("cost_bounds.csv", index=False)
assert (
    not s.all_five.any()
    and (
        s.query("market=='Pooled'").positive_free / s.query("market=='Pooled'").months
        < 0.7
    ).all()
)
names = dict(
    flow="Spot vs futures",
    venue="Cross-exchange",
    liquidations="Liquidations",
    liquidations_lag24="Liquidations (delayed)",
    imbalance="Book imbalance",
    liquidity="Displayed liquidity",
)
out = """# Phase 5G | Five information sources

**No candidate qualified.** All 15 pooled tests lost money at the 12 bp benchmark plus signed funding. Even removing all fees and slippage on those same trades, no pooled rule reached 70% profitable months. This is a bound on the same calls, not an estimate of personal execution costs.

[Audit](AUDIT.md) | [Coverage](coverage.csv) | [Protocol](PROTOCOL.md) | [Timing amendment](AMENDMENT.md) | [Scores](scores.csv) | [Controls](comparisons.csv) | [Months](monthly.csv) | [Cost bounds](cost_bounds.csv) | [Registry](registry.csv)

## Pooled results

Net values are basis points per priced trade. One basis point is 0.01%. The final column adds back 12 bp and retains funding. The markets and periods differ by source, so these figures do not rank sources on a common sample.

| Input | Hold | Priced | Net bp | 95% interval | Profitable months | At zero fee and slippage |
|---|---|---:|---:|---:|---:|---:|
"""
for r in s.query("market=='Pooled'").sort_values(["rule", "h"]).itertuples():
    out += f"| {names[r.rule]} | {r.h // 60}h | {r.priced:,} | {r.net_bp:+.2f} | {r.lo:+.2f} to {r.hi:+.2f} | {r.positive}/{r.months} | {r.positive_free}/{r.months} |\n"
out += """
Daily spot flow earned 7.79 bp after funding before trading costs. After costs it lost 4.21 bp on average, and 32 of 81 months were profitable. It needed 57. The 95% interval includes both losses and gains.

The only positive individual mean was delayed daily silver liquidation reversal at +82.09 bp across six trades in six weeks. The power calculation required 35 independent observations. Some bootstrap draws contained no trades, leaving the interval undefined. Only five of eight months were profitable. Daily gold cross-exchange had 227 usable hours and zero calls. The four calls missing funding across the pooled tests stayed unpriced.

## How the decision was made

The 69 evaluations comprise 54 individual and 15 pooled rows. All five gates recorded zero passes. The registry carries forward 343 slots, adds the 75 original slots and five delayed daily liquidation slots. Six unmatched metal spot slots and five original daily liquidation slots remain unavailable at p = 1. The first-day liquidation sample never overlaps the original daily input hour. The delayed test uses the same hour one day earlier and cannot resolve the original timing. No approval is possible from that sparse sample.

1. Both the mean and its lower 95% bound must be positive. The paired bootstrap uses 3,000 circular seven-day samples synchronized across markets.
2. Lower bounds must beat the strongest control on both matched calls and all opportunities. The best control is selected again in each draw among 12 alternatives including cash and frozen Phase 5E.
3. At least 70% of eligible months must be positive, counting silence, with a positive total after removing the best month.
4. Each fixed rule faces 9,999 synchronized weekly block permutations within each month. Holm correction covers all 423 slots at 5%. There was no fitted selection step. The smallest new raw p was 0.0066 and all new adjusted values were 1.
5. Occupied weeks proxy independent observations for 80% power. The scores give the requirement at a positive observed mean and at +1 bp. A missing requirement at a nonpositive effect is a failure.

All decisions precede entry by 60 minutes. The original barriers, adverse ties, timeouts and signed funding are unchanged. Flow, venue and liquidation grids start in April 2020 for BTC and ETH. Book grids start in January 2023. Metals have under two years of data. This is reused research history ending December 30, 2026 UTC. No sealed data, live model or Phase 6 changes.

## Individual markets

Each cell shows net bp per priced trade followed by the number of priced trades.

| Input | Hold | BTC | ETH | Gold | Silver |
|---|---|---:|---:|---:|---:|
"""
for (k, h), d in s.groupby(["rule", "h"]):
    cells = []
    for market in ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]:
        a = d[d.market == market]
        cells.append(
            "Unavailable"
            if a.empty
            else "No calls"
            if not a.priced.iloc[0]
            else f"{a.net_bp.iloc[0]:+.2f} ({a.priced.iloc[0]:,})"
        )
    out += f"| {names[k]} | {h // 60}h | " + " | ".join(cells) + " |\n"
out += """
## Next decision

Keep Phase 6 closed. Before registering more trading rules, measure how quickly the four continuously sampled signals lose predictive information. Compare the same timestamps with returns during the notice period and after entry. Preserve the one-hour notice for any eligible rule. Keep liquidation timing unresolved until continuous data are available. Treat this as a proposed diagnostic only.

## Reproduction

Use the research workspace, Python 3.13, the parent requirements and the additional requests dependency here. Restore the original Phase 5E and 5F local panels using their reproduction instructions if absent. Run the notebook or the commands below from phase5g. Keep the sibling phase5 replay code and phase5f registry in place. The ZIP contains scripts and aggregate results only. Use a clean local directory for a fresh download. Vendor revisions or rate limits may affect future downloads. Preserve the supplied receipts for comparison.

~~~text
python check_control.py
python fetch.py
python external.py
python inputs.py
python score.py
python verify.py
python publish_local.py
~~~

The shipped objects.csv fixes the archive list. inventory.py and probe.py are optional source discovery tools. Existing verified local files allow offline scoring. The delay exception is documented in the amendment.
"""
Path("REPORT.md").write_text(out, encoding="utf8")
cells = [
    dict(
        cell_type="markdown",
        metadata={},
        source=[
            "# Phase 5G historical replay\n",
            "Run in research/phase5g. See REPORT.md for prerequisites. Public downloads are optional when cached.",
        ],
    )
]
for i, src in enumerate(
    [
        "import subprocess,sys\nfrom pathlib import Path\nassert Path('PROTOCOL.md').exists()\ndef run(name): subprocess.run([sys.executable,name+'.py'],check=True)\nrun('check_control')",
        "if not Path('local/depth.json').exists():\n    run('fetch')\n    run('external')",
        "run('inputs')",
        "run('score')",
        "run('verify')",
        "import pandas as pd\npd.read_csv('scores.csv').query(\"market=='Pooled'\")",
    ]
):
    cells.append(
        dict(
            id=f"stage-{i}",
            cell_type="code",
            metadata={},
            source=src.splitlines(True),
            execution_count=None,
            outputs=[],
        )
    )
cells[0]["id"] = "intro"
Path("InsightAxis-Phase5G.ipynb").write_text(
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
    if p.suffix in [".py", ".ipynb", ".md", ".csv", ".txt"]
)
Path("manifest.json").write_text(
    json.dumps(
        {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}, indent=2
    )
)
with zipfile.ZipFile("InsightAxis-Phase5G.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for p in files + [Path("manifest.json")]:
        z.write(p)
with zipfile.ZipFile("InsightAxis-Phase5G.zip") as z:
    assert z.testzip() is None
