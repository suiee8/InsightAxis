# Recorder recovery, 24 December 2026

## What changed

The Phase 25 journal keeps all earlier decisions, settlements and missed slots. The collector now isolates a failed market request or an inconsistent candle during capture so it can still record other eligible markets. It logs affected trial IDs and fails the health check for that pass. Registration drift, invalid receipts and unexpected errors still stop processing. Phase 28 now reports a partial price update as degraded and retries on the next normal pulse.

The XAG-v2 reader reconciles two disputed three-minute candles on December 19 and four three-minute plus three five-minute candles on December 20. For each discrepancy it checks exchange aggregate trades against the native candle and its constituent minutes. Zero-volume minutes must contain no trades. Independent minute pagination, source checksums, trade ordering and higher timeframe checks remain mandatory. Failed verification leaves the affected session quarantined. The original exchange bars and frozen registration remain intact. The existing December 13 amendment still applies.

The separate descriptive model also had ten disputed candles on December 12. A pinned check against that day's archive restores the descriptive series only. The historical registered experiment retains its original exclusions. With the gaps resolved, observation windows no longer restart on those dates. Rebuilding changes which windows qualify, so the number of descriptive outcomes changed from 131 to 130.

## Model evaluation

The Phase 28 model updates estimated probabilities of reaching a target before a stop. These estimates are separate from the Phase 25 comparison journal. The rebuild through December 23 UTC added 130 resolved observations to the fixed baseline and changed 39 of 88 estimates. The 130 include long and short observations on overlapping markets and timeframes. They are not independent trades.

For each resolved observation the new report compares the most recent estimate published strictly before the decision with the frozen probability for the same market, timeframe and side. It computes the average squared probability error, or Brier score. Lower scores are better. Seven observations lacked an earlier publication. The history currently retains the most recent 120 publications, so the scored sample can change over time.

| Market | Added outcomes | Changed estimates | Scored outcomes | Baseline | Published |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bitcoin | 50 | 13 | 46 | 0.242629 | 0.241230 |
| Ethereum | 64 | 15 | 61 | 0.231299 | 0.231489 |
| Gold | 3 | 3 | 3 | 0.132510 | 0.132510 |
| Silver | 13 | 8 | 13 | 0.202102 | 0.202155 |
| Overall | 130 | 39 | 123 | 0.230040 | 0.229617 |

Of the 123 scored observations, 73 had estimates different from baseline. Overall error declined by 0.18% relative to baseline. The sample is small and the direction differs across markets. No sustained improvement, trading edge or profitability is established. No model was promoted. The scores are in the versioned snapshot and the weekly and monthly reports under `publishedScores`.

## Verification and deployment

At 17:18 UTC (22:48 IST), the scheduled Windows job recorded the first XAGUSDT one-minute forward decision. It arrived 17.124 seconds into the 60-second window with 13 source receipts. Settlement is pending. The journal then held 84 decisions, 71 settlements and 514 missed slots. Three additional slots expired between the earlier audit snapshot and recovery. A scheduled check also reported an amendment mismatch during the code update and recovered after the digests were synchronized.

All 32 targeted tests passed. The offline replay reproduced 5,680 saved observations and all 32 registered trial results. The extracted private package passed the offline registration, journal and learning rebuild checks on Windows and in a network-disabled Linux container. The systemd timer and service syntax passed validation with the local Ubuntu interpreter substituted for the future host path. No cloud account, paid resource or remote writer was created.

Use the [deployment instructions](../deploy/recorder/README.md) for cutover. The archive is a rehearsal snapshot and must be regenerated from the latest data after the laptop workers stop. The current Windows jobs still need an awake, connected laptop. The earlier missed slots remain unavailable.

Run `apps/api/.venv/Scripts/python.exe deploy/recorder/check.py --live` for current counts and health. Omit `--live` to reproduce the stored model using the local inputs.

## Silver window review, 27 December 2026

The native XAGUSDT candles and the bars aggregated from one-minute observations disagreed in two forward windows. The independent review matched all 56 disputed three-minute candles out of 1,002 and all nine disputed five-minute candles out of 199 to aggregate trades. Each accepted difference involved a minute with no trades. The review requires matching prices and volumes at both resolutions and rejects truncated or discontinuous responses. The results explain the differences without rewriting a candle, replaying a missed decision or changing eligibility.

Run the following from the project root with the original local receipts. The first argument is the trial interval. The second is the decision boundary in UTC milliseconds. Omit the fetch flag for offline replay after the trade receipts are cached under the ignored artifacts directory.

~~~powershell
apps/api/.venv/Scripts/python.exe scripts/research/silver_window.py 3m 1798394040000 --fetch
apps/api/.venv/Scripts/python.exe scripts/research/silver_window.py 1m 1798394340000 --fetch
~~~

The tool requires the original candle requests. It only fetches public aggregate trades for disputed bars. A missing or inconsistent input stops the review. These checks are diagnostic. The frozen forward study can still reject a conflicting future observation.
