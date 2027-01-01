# InsightAxis | Historical research and setup replay

[Weekly model and product comparison](WEEKLY-COMPARISON-2027-01-01.md)

**Phase 6 final result — No call.** None of the 16 tests passed a historical gate. The only continuation is the frozen paper observation. [Report](phase6/InsightAxis-Phase6.pdf) · [Receipts and reproduction](phase6/HANDOVER.md)

**Earlier Stage C decision — no validated setup.** The six setups failed both settings. No forward test was opened. The historical workspace is available in Trading → Setup history. See the [final report](stageC/REPORT.md), [all 12 scores](stageC/scores.csv), [855-slot registry](stageC/registry.csv), [open-interest audit](stageA/REPORT.md) and [confirmed swing checks](stageB/REPORT.md). The reports below preserve the earlier research chronology.

## Historical research through Phase 5H


**No trading rule qualified.** The 60-minute lead left very few hourly calls after calibration, and even those calls lost money after costs. The volatility forecasts improved in some markets. This research used previously examined history ending December 30, 2026 UTC. The live model and frozen forward test were left untouched.

[Phase 5H timing and regime results](phase5h/REPORT.md) | [Timing diagnostics](phase5h/decay.csv) | [Trading evaluations](phase5h/scores.csv) | [Reproduction notebook](phase5h/InsightAxis-Phase5H.ipynb)

[Phase 5G source audit and results](phase5g/REPORT.md) | [All 69 evaluations](phase5g/scores.csv) | [Reproduction notebook](phase5g/InsightAxis-Phase5G.ipynb)

[Phase 5F costs and calibration](phase5f/REPORT.md) · [Cost calculator](phase5f/costs.html) · [Reproduction notebook](phase5f/InsightAxis-Phase5F.ipynb)

[Phase 5E payoff results](phase5e/REPORT.md) · [All 15 comparisons](phase5e/scores.csv) · [Reproduction notebook](phase5e/InsightAxis-Phase5E.ipynb)

[Phase 5D lead-time results](phase5d/REPORT.md) · [All 60 comparisons](phase5d/scores.csv) · [Reproduction notebook](phase5d/InsightAxis-Phase5D.ipynb)

## What the calibrated model did

| Horizon | Calls | Correct on calls | Coverage | Net bp per priced call | 95% interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 hour | 662 | 48.64% | 0.51% | −12.06 | −16.45 to −8.64 |
| 4 hours | 1,197 | 45.70% | 3.73% | −12.72 | −16.71 to −8.93 |
| 1 day | 1,605 | 44.05% | 32.07% | −15.23 | −23.39 to −7.25 |

One basis point is 0.01%. The calculation assumes a 0.10% round-trip taker fee, 0.01% slippage each way and signed funding. Missing funding excludes a trade from the economic calculation. Intervals use paired seven-day blocks. Horizons overlap and should be read separately.

Calibration improved the hourly three-class Brier score from 0.60525 to 0.60366. Daily calibration made it worse. For the separate [volatility forecasts](phase5/risk.csv), LightGBM reduced mean absolute error versus HAR by 0.69 bp at one hour and 1.45 bp at four hours in the pooled sample. ETH also met the error-reduction criteria at both horizons. There was no supported daily improvement. Gold and silver have insufficient history.

## Evidence by phase

| Phase | Finding | Results | Notebook |
| --- | --- | --- | --- |
| [0](phase0/README.md) | The corrected activity filter left the rolling model three hits behind always non-up. | [Audit](phase0/results/scores.csv) | [Audit notebook](phase0/InsightAxis-Phase0.ipynb) |
| [1](phase1/README.md) | Monthly walk-forward calls averaged −11.47 bp after costs. | [Baselines](phase1/report/scores.csv) | [Walk forward](phase1/InsightAxis-Phase1.ipynb) |
| [2](phase2/README.md) | All three first-touch horizons lost money. | [Targets and controls](phase2/report/scores.csv) | [Barriers](phase2/InsightAxis-Phase2.ipynb) |
| [3](phase3/README.md) | None of 105 feature comparisons met the economic conditions. | [Increments](phase3/report/scores.csv) | [Combined run](phase3/InsightAxis-Phases-2-3.ipynb) |
| [4](phase4/REPORT.md) | None of 64 patterns passed. Earlier ETH calls use a logistic proxy. The wave test covers one confirmed impulse definition. | [Controls](phase4/comparisons.csv) · [Year and volatility](phase4/slices.csv) | [Patterns](phase4/InsightAxis-Phase4.ipynb) |
| [5](phase5/REPORT.md) | None of 15 calibrated trading comparisons passed. | [Controls](phase5/comparisons.csv) · [Power and uncertainty](phase5/direction.csv) | [Calibration and risk](phase5/InsightAxis-Phase5.ipynb) |
| [5B](phase5b/REPORT.md) | Neither adaptive payoff model qualified in any of 30 comparisons. | [Controls](phase5b/comparisons.csv) · [All 150 alternatives](phase5b/results.csv) | [Payoff forecasts](phase5b/InsightAxis-Phase5B.ipynb) |
| [5C](phase5c/REPORT.md) | None of 78 rules passed. Daily silver had only 22 occupied weeks against an estimated 206 independent calls needed. | [Controls](phase5c/comparisons.csv) · [228-test registry](phase5c/cumulative_registry.csv) | [Replay](phase5c/InsightAxis-Phase5C-Replay.ipynb) |

## What was recovered and checked

The repository now includes the original Phase 4 through 5C reports and notebooks, plus 24 missing horizon-specific Phase 2 and 3 tables. The original 5B interruption came from expecting 540 folds. Two daily metal folds were unavailable. The completed 5B and 5C archives have exactly the same 538 evaluation folds as Phase 5. The resumed 5C run retained its original trial IDs. Missing observations were left missing.

The archive verifier checks 2,681 manifest entries, the earlier audit and aggregate reports, training gaps, calibration and threshold choices, monthly results, Holm corrections, and matching outcomes across the three Phase 5 runs. It recalculates hits and payoffs from 166,650 opportunities across 633 model and control rows, including pooled summaries. Those rows are not independent trials.

The offline replay refits the observed Phase 5 models month by month. It compares 192 training and 180 prediction files with the original Colab export. Decisions, thresholds and labels must agree exactly. Floating forecasts allow relative tolerance 0.00001 and absolute tolerance 0.000001. The replay perturbs future prices and outcomes to detect leakage. Earlier fits, 5B and 5C strategy generation, shuffled fits and bootstrap intervals rely on the archived runs. The Colab notebooks retain those full procedures.

## Reproduce locally

Run from the repository root using Python 3.13 and uv. Keep the private archives in Downloads or pass their directory as the first argument to each Python script. Keep the original filenames listed in [SOURCES](verify_history.py). The combined Drive ZIP holds the Phase 4, 5 and 5B folders. Phase 5C is a separate export.

~~~powershell
uv venv --python 3.13 research/.venv
uv pip install --python research/.venv/Scripts/python.exe -r research/requirements.txt
research/.venv/Scripts/python.exe research/verify_history.py
~~~

### Optional offline replay

The default install excludes LightGBM because of [GHSA-fhjh-xqqj-cjf5](https://github.com/advisories/GHSA-fhjh-xqqj-cjf5). Recreate any older research environment before use. Installing a shorter requirements list alone leaves old packages installed.

Only the historical model refit needs the original LightGBM 4.6.0 environment. For that step, use a disposable machine with trusted archives and no credentials. The optional command below creates an isolated Python environment. This isolates dependencies only. It does not sandbox native code or patch LightGBM.

~~~powershell
uv run --no-project --isolated --python 3.13 --with-requirements research/requirements.txt --with lightgbm==4.6.0 python research/phase5/replay_source.py
~~~

The replay and the separate metals experiment train in memory and use ordinary prediction. Never load external or previously saved models, resume a model, or request SHAP contributions with this version. Treat any exported model as output only. The CI guard checks the reviewed Python entry points for changes to these constraints.

For a full Colab reproduction, the notebooks reference the original private Drive folders by timestamp. Keep those inputs in place. The aggregate CSVs alone cannot reproduce a model fit. Occupied weeks approximate independence. Historical release timing, especially for positioning data, remains uncertain.
