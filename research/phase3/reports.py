"""Format only the verified aggregate CSVs. Rebuild with Python 3."""
from pathlib import Path
import csv
root=Path(__file__).resolve().parents[1]
def data(p):
    with (root/f"phase{p}/report/scores.csv").open() as f:
        return {(r["market"],r["h"],r["model"]):r for r in csv.DictReader(f)}
a,b=data(2),data(3)
def table(header,rows):
    def line(x):
        return "| "+" | ".join(map(str,x))+" |"
    return "\n".join([line(header.split()),line(["---"]+["---:"]*(len(header.split())-1))]+[line(x) for x in rows])
def pct(x):return f"{float(x)*100:.2f}"
def num(x):return f"{float(x):.2f}"
def rng(x,y):return f"{num(x)} to {num(y)}"
def count(x):return f"{int(float(x)):,}"
models="selected past_majority always_up previous momentum_4h logit_aligned always_down abstain".split()
groups="returns flow funding_premium position btc_lead calendar macro".split()
for p in (2,3):
    out=root/f"phase{p}"
    if p==2:
        intro="""# Phase 2 · First-touch targets

**No horizon passed.** With the 60-minute lead, the model lost 11.62, 12.13 and 14.51 basis points per trade on the one-hour, four-hour and daily targets. The hourly model won 50.36% of priced trades before costs. It needed 70.32% at its observed payoffs. None of the 83 pooled hourly or four-hour months were profitable. The daily model made money in 21 of 83 months.

[Methods and leakage checks](METHODS.md) · [Notebook](InsightAxis-Phase2.ipynb) · [Executed Colab](https://colab.research.google.com/drive/1y-gpGR6fJrc9sfdKEOPIiVmeduqIvsOP) · [Experiment log](report/experiments.csv)

The 194 monthly partitions contain 8,403,240 minutes and produced 810,931 overlapping examples. The model used up, down and no-trade labels. Both barriers hit first in the same minute meant a loss for either side. A timeout paid the actual signed change. At the one-hour horizon there were 131 ambiguous first touches and 19,559 timeouts. Missing funding excluded eight hourly and two four-hour opportunities from the cost comparison. No daily opportunity lacked funding.

The first run had less December funding coverage because the public endpoint was unavailable. The [initial report](initial-coverage/experiments.csv) and the final run have separate ledgers with the same trial numbers. The final run recovered additional historical funding. The repeated random seeds do not count as additional independent placebos."""
    else:
        intro="""# Phase 3 · Six feature additions

**No reliable edge emerged.** Relative to the matched returns model, the full set reduced the daily loss by 2.26 bp per opportunity. It still lost 11.29 bp per trade. Hourly flow helped per opportunity while reducing trade coverage. Across the pooled sample, all three final intervals were entirely below zero. None of the 105 reported comparisons cleared the economic conditions.

Daily silver was the exception worth checking. It earned 6.33 bp per trade over 184 priced trades, with 8 profitable months out of 10. Its 95% interval ran from −11.71 to +24.93 bp, and its paired advantage over the strongest baseline also included zero. Silver has insufficient history. The positive average cannot support a live change.

[Combined Colab source](InsightAxis-Phases-2-3.ipynb) · [Methods and sources](METHODS.md) · [Availability](report/availability.csv) · [Experiment log](report/experiments.csv)

## What changed with each group

Each entry shows the change in net basis points per priced opportunity from the preceding design. Positive numbers indicate smaller losses or larger gains. The first row is the matched model's level. The next six use the same expanding logistic optimizer. The BTC lead applies only to ETH and the macro inputs only to metals. Unaffected markets carry their prior forecasts into the pooled calculation.

"""+table("Group 1h 4h Daily",[[name]+[num(b["ALL",h,g]["delta_bp" if j else "net_opportunity_bp"]) for h in ("60","240","1440")] for j,(name,g) in enumerate(zip(["Returns level","Flow and intensity","Funding and premium","Positioning","BTC lead","Calendar and scheduled Fed events","Dollar and auction yield"],groups))])+"""

The [per-market increments and paired intervals](report/scores.csv) include a separate row for every step. The returns row's delta against Phase 2 includes the change of optimizer. The six feature increments start after that row."""
    desc=[];comparison=[];accuracy=[]
    for h,tag in zip(("60","240","1440"),("1h","4h","1d")):
        for m in ("BTCUSDT","ETHUSDT","XAUUSDT","XAGUSDT","ALL"):
            lab=tag+" "+(m[:3] if m!="ALL" else "pooled")+("†" if m.startswith("XA") else "")
            prev=[a[m,h,j] for j in models]
            x=prev[0] if p==2 else b[m,h,"macro"]
            col=prev if p==2 else [x,b[m,h,"returns"]]+prev
            desc.append([lab,count(x["priced_trades"]),pct(x["accuracy"]),pct(x["coverage"]),pct(x["gross_win_rate"]),pct(x["break_even"]),num(x["net_trade_bp"]),rng(x["trade_lo"],x["trade_hi"]),count(x["independent_for_1bp"])])
            comparison.append([lab]+[num(y["net_opportunity_bp"]) for y in col])
            accuracy.append([lab]+[pct(y["accuracy"]) for y in col])
    header="Horizon/market "+("Phase3 Matched " if p==3 else "")+"Phase2 Majority Up Previous Momentum Aligned-logit Down Cash"
    body=intro+"""

## Trading results

One basis point is 0.01%. Fees are the approved 0.10% round-trip assumption. Slippage is assumed at 0.01% per side. Signed funding is charged or credited while held. Accuracy includes no-trade labels. Coverage measures the share traded. Gross wins and break-even use priced trades and the observed payoff distribution. The last column estimates the independent trades required to detect +1 bp at 80% power with family correction. Raw trade counts overstate independence.

"""+table("Horizon/market Priced-trades Accuracy% Coverage% Win% Break-even% Net-bp/trade 95%-range Required",desc)+"""

† Gold and silver have **insufficient history**. BTC and ETH launched on September 9 and November 29, 2019. Both minute histories start December 31, 2019. Gold launched January 5, 2026 and silver January 7. Gold's January 1 archive prefix failed the activity screen before launch. [Contract dates and primary sources](../phase1/README.md) give the archive details. The final included day is December 30, 2026 UTC. All results are exploratory.

## Basis points per priced opportunity

Abstentions earn zero. Previous uses the last completed hour. Momentum uses four completed hours. Aligned logistic uses return signs and non-overlapping examples. Cash always abstains.

"""+table(header,comparison)+"""

## Three-class accuracy in percent

"""+table(header,accuracy)+"""

[All scores](report/scores.csv) · [Monthly results](report/months.csv) · [Fold audit](report/folds.csv) · [Observed and shuffled results](report/placebo.csv)

The paired intervals resample seven-day blocks together across markets. Each horizon used 100 full shuffled comparisons. The minimum corrected p-value exceeds 5% at that resolution. No significance claim is possible. The losses and uncertainty independently rule out a pass.
"""
    (out/"README.md").write_text(body,encoding="utf8")
