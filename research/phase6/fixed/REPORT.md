# Historical decision | No call

None of the 16 registered tests passed a gate. Ten negative means, four positive means, two without calls. No historical candidate. No additional rule search. Unwind had one BTC call at each horizon and none on ETH. The sample cannot establish its effect.

[All results](results/scores.csv) · [Paired comparisons](results/paired.csv) · [949 slots](results/registry.csv) · [330 monthly checks](results/checks.csv) · [Definitions](PLAN.md)

The frozen definitions are in commit 0ad8804 and the Colab code in 40ebd5d. Run fixed.ipynb in free Colab CPU with the original Phase 2 and 3 archives and Phase 5C Drive directory. The observed run used the hash-checked Phase 5C cache. It verified daily controls and execution against the original and used the original observed-path walk-forward model routines for both horizons. The 318 test folds cover 5,862 opportunities. Each of 330 monthly partitions passed a future-price and feature shock. Each test fold additionally passed a control outcome shock.

Drive folder Phase6-final-20270101-150929-464708 contains the full manifest, inputs, predictions and placebo matrix. The latter three are omitted from the local receipt. Verify the committed tables and cumulative adjustment with verify.py. Run freeze.py check to check the definitions. A blank confidence bound means at least one resample could not price a call. No rule may be promoted from these data.
