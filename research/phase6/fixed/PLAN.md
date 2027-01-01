# Final historical hypotheses

Slots 934â€“949 follow all 933 prior slots. Use BTCUSDT and ETHUSDT with 1,440 and 4,320 minute holds, four rules per cell. The screen admits all four cells. No pooling or later rule search. Historical success is candidate only.

Use the Phase 5 grid, UTC minutes divisible by h, entry T, call Tâˆ’60. The first three eligible months are reserved for expanding training, calibration and selection. Drop entries before month start + h + 60 or ending after the month. Never overlap within a test. Use only the last completed UTC daily bar at the call cutoff. A first-close event belongs only to that day's close, consumed even if the next eligible grid misses it. No carrying events through a skipped day. Initialize in January 2020. Missing or inactive minutes invalidate that daily candle and restart the daily history.

1. Momentum is the sign of log(close / close 20 days earlier), zero abstains.
2. Break follows the first strict close beyond each latest confirmed high or low. Consume each level once.
3. Wave3 uses the latest three alternating confirmed points, inclusive 38%â€“79% retracement with positive initial leg and a higher second low. Mirror exactly for shorts. Use only the first strict close through the middle level once the setup exists. A newer pivot replaces the triple.
4. Unwind is the original Phase 5C hourly decision, positive only, no invented OI.

Use Stage B Structure at 1,440 minutes. Seed Wilder ATR with 14 true ranges. High first, earliest equal extreme. Confirm a closing reversal >=2 current ATR and seek the opposite extreme on the next bar. Process confirmation before evaluating the close. No retrospective use. Simultaneous opposite breaks abstain.

Use the unchanged Phase 2 barrier, minute settlement, signed funding, timeout, same-minute double loss and 12 bp fee plus slippage total. Rebuild Phase 5 controls with the same 31-input expanding fit, scaling and cutoff selection. The three-day grid is a subset of eligible daily timestamps. Reuse the same archived Phase 3 input vector at the identical cutoff and recompute the only horizon-dependent covariate (scheduled meeting within hold, x26). Verify daily controls and execution against Phase 5C.

Use the Step 1 shared calendar, 3000 seven-day draws and 99999 monthly weekly-block shuffles plus identity. Preserve Phase 5C seeds, matched and opportunity comparator reselection, plus-one and gate definitions. Holm and power use 949 slots. Gate 1 needs positive net mean and lower bound. Gate 2 needs positive lower bounds on both paired margins. Gate 3 needs 70% positive months including silence and positive total excluding the best. Gate 4 requires Holm <=0.05. Gate 5 needs occupied weeks at least the required independent calls at the observed positive mean. No calls means no priced evidence. Never promote historically.
