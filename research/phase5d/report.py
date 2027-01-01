from pathlib import Path
import json,csv,hashlib
here=Path(__file__).resolve().parent
rows=list(csv.DictReader((here/'scores.csv').open()))
coverage={v['trial']:v['active'] for v in csv.DictReader((here/'month_coverage.csv').open())}
report="""# Phase 5D | Does later information improve calls?

**No candidate qualified for Phase 6.** All 12 pooled averages were negative. Of 60 comparisons, 46 lost money, six positive averages came from metals with insufficient history, and eight had no priced calls. No comparison cleared any of the five conditions. All data end on December 30, 2026 UTC. This is exploratory research.

## Same entries at four lead times

The lead is the time from the prediction to entry. A 5-minute lead for a one-hour trade means predicting at 09:55 for entry at 10:00 and exit by 11:00 UTC. Each lead used the same 166,650 opportunities across BTC, ETH, gold and silver. The three horizons overlap. Read them separately.

| Hold | Lead | Calls | Hits | Coverage | Gross bp | Net bp | 95% net interval | Active months | Positive months |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
"""
for v in sorted((r for r in rows if r['market']=='Pooled'), key=lambda r:(int(r['h']),int(r['lead']))):
    report+=f"| {int(v['h'])//60}h | {v['lead']}m | {int(v['calls']):,} | {float(v['accuracy']):.2%} | {float(v['coverage']):.2%} | {float(v['gross_bp']):.2f} | {float(v['net_bp']):.2f} | {float(v['lo']):.2f} to {float(v['hi']):.2f} | {coverage[v['trial']]}/81 | {v['positive']}/81 |\n"
report+="""
Hits measure first touches in the direction called. Gross and net are basis points per priced call. One basis point is 0.01%. The 30-minute hourly model earned 2.60 bp gross and received 0.26 bp in average funding credits. The assumed 10 bp round-trip fee and 2 bp slippage left a 9.14 bp loss. The paired change relative to 60 minutes was +0.010 bp per opportunity, with a 95% interval from −0.022 to +0.040. Fewer trades can reduce total losses even when the loss per trade grows, as happened at 15 minutes.

## What failed

1. No lower 95% net return bound exceeded zero. Empty bootstrap samples prevent a positive bound.
2. No policy beat the strongest control with positive paired lower bounds both per opportunity and on matched calls. The best control is reselected in each of 3,000 shared seven-day calendar draws. Shorter leads also face the original 60-minute policy.
3. No policy earned money in 70% of all test months and stayed profitable after removing its best month. Among pooled tests the most positive months were 27 of 81.
4. Each lead completed 199 synchronized weekly shuffles with model, calibration and threshold refits. At least six shuffled scores equaled or beat each observed score. Even zero additional exceedances through 5,999 shuffles would give a minimum raw p of 7/6,000 and a minimum Holm-adjusted p of 0.336 across 288 tests. The registered stopping rule therefore ended the search. The floor columns are bounds. The p and holm columns contain conservative 1 values for unfinished runs, not estimates from 5,999 refits.
5. No positive mean had enough occupied weeks for the 80% power requirement. Weeks approximate independent observations. The strongest positive mean was daily silver at five minutes, +13.70 bp with a lower limit of −17.59. It had 20 occupied weeks against 1,540 required independent calls.

## Implication for Phase 5E

A volatility filter applied only to existing calls cannot rescue any intraday comparison. The most active pooled intraday policy traded in 49 months. Even perfect selection would need 57. Test volatility and expected payoff on the full opportunity set before applying the silence rule. Keep all five gates. No new study has been run.

## Audit and reproduction

[Registered design](PLAN.txt) · [Trial IDs](registration.csv) · [All scores](scores.csv) · [Controls](comparisons.csv) · [Monthly payoffs](monthly.csv) · [Month feasibility](month_coverage.csv) · [Registry](registry.csv) · [Notebook](InsightAxis-Phase5D.ipynb)

The common Phase 5 entry grid and barriers were fixed using information available at the earliest decision. The 31 features were rebuilt at each cutoff from completed minutes and lagged releases. Historical feed delays may differ from real execution. Training, probability calibration, cutoff choice and testing are separated by at least one full horizon. Ties lose, timeouts settle at actual returns and unknown funding excludes the observation from economic scores. Phase 5's 60-minute predictions and cutoff choices matched exactly. New bootstrap draws can give slightly different bounds.

Use the Python 3.13 environment in [research setup](../README.md) with the original Phase 2, 3 and combined 4/5/5B ZIPs in Downloads. In this directory run prepare.py, replay.py, score.py and verify.py in order. The notebook runs those same scripts. Local Parquet partitions stay in the ignored local directory. The first input check stopped before fitting when one warm-up day was absent. The preparation script now takes the previous day from the verified 2019 archive. No trial or threshold changed.
"""
(here/'REPORT.md').write_text(report,encoding='utf8')
cells=[]
def add(src,md=False):
    c=dict(cell_type='markdown' if md else 'code',metadata={},source=src.splitlines(True))
    if not md:
        compile(src,'Phase5D','exec')
        c.update(outputs=[],execution_count=None)
    cells.append(c)
add('# InsightAxis | Phase 5D\nOpen in research/phase5d with the research Python environment. Requires the original historical archives in Downloads. Run all cells to rebuild local partitions and replace the derived Phase 5D tables. No live data or forward test.',True)
add("""from pathlib import Path
import sys, subprocess
import pandas as pd
assert Path('registration.csv').is_file()
def run(script):
    subprocess.run([sys.executable, script+'.py'], check=True)
print(Path('PLAN.txt').read_text())""")
for script in ['prepare','replay','score','verify']:add(f"run('{script}')")
add("""scores=pd.read_csv('scores.csv')
scores[scores.market=='Pooled'][['lead','h','calls','accuracy','coverage','gross_bp','net_bp','lo','hi','positive','months','all_five']]""")
(here/'InsightAxis-Phase5D.ipynb').write_text(json.dumps(dict(cells=cells,metadata={'kernelspec':{'name':'python3','display_name':'Python 3','language':'python'}},nbformat=4,nbformat_minor=4),indent=1),encoding='utf8')
