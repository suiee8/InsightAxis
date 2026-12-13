# Why all 44 perpetual selections returned No trade

13 December 2026 · [Analyze audit](analyze-audit.json) · [Per-run support](../apps/api/src/insightaxis_api/ledger/replay_support.json) · [Archive checks](perp-gap-checks.json)

## Findings

The original live path supplied no classifier score, appended a paired-replay rejection to every preview, and replaced the structural candidate grid with the one-ATR previews. The snapshot endpoint also rejects any positive verdict for this disabled family. A valid chart, a favorable descriptive rate or a larger stop alone could never authorize a trade. Retain the safety lock until a separately approved model and policy exist.

The corrected display uses a digest-pinned summary of all 62 registered comparisons across 44 combinations. It distinguishes the reference, volatility-stop diagnostic and guarded policy. Analyze shows separate runs even where the dashboard summarizes one registered window. Comparison windows overlap across intervals and some trials cover different eras. Do not add them together to meet a minimum.

| Check across 44 combinations | At least one individual run meeting the check |
| --- | ---: |
| At least one comparable pair | 24 |
| At least 30 occupied UTC days | 19 |
| At least 30 pairs in each of three blocks | 4 |
| At least 30 comparable fills on each diagnostic arm | 0 |
| Eligible calibrated ranking policy | 0 |

The four combinations with full pair counts are early BTC and ETH at 5m and 15m. The largest volatility-stop fill count was nine, in early ETH 5m. Guarded fills were zero throughout. BTC 4h and ETH 4h had complete funding for zero of six and one of five active windows respectively. The bounded funding recheck reproduced 168 missing marks. No model was fit to the diagnostic arms, abstentions or manually entered trades. The registration cap remains 261.

## Browser results

All 44 combinations saved No trade snapshots. In this run, the required 48-bar volatility distance exceeded one ATR on all 104 previews. It exceeded five ATR at the reference price on 36 combinations. Costs exceeded the approved share on 62 previews. Reasons overlap. The engine also checked 426 structural and volatility-stop candidates. None passed all price, risk and cost checks. These are observations at the recorded closes, not new strategy trials.

The current Analyze route excludes the older development report because its study window included the excluded period. The previous descriptive hit rates and return intervals consequently appear unavailable. The isolated replay export contains no approved classifier or unconditional barrier estimates. The UI does not present a paired average as a calibrated probability.

## Corrections and remaining limits

- Resolve secondary candle windows at the selected candle close. A five-minute refresh crossing 14:00 UTC had left ETH daily without its completed volatility history. Refresh throttling now resets on a changed primary close. Require exactly three complete UTC days and the preceding five-minute close. Reject short or discontinuous series.
- Check structural and outward tick-rounded volatility stops separately from the original illustrative ladder. Preserve the ATR, volatility, reward, friction and evidence limits. The preview stays discretionary.
- Rechecked 49 incomplete open-interest sessions against checksum-verified daily archives. Every file had 288 distinct timestamps with backward steps. Silver on December 12 also contained zero open interest and zero value at 20:20 UTC. All remain quarantined. The four previously disputed silver sessions also reproduced 14 discrepancies at 3m and four at 5m against aggregated 1m candles.
- The [registered replay](PHASE25.md) and prior studies reproduced their original results. No observations from March 1, 2025 through October 31, 2026 UTC were requested for this analysis. No thresholds, study identities, registration counts or eligibility settings changed.

## Verification

Run the existing registered replay commands first. After rebuilding the support export, verify its digest against the API pin. Never update the pin merely to force a mismatch through. The following commands use the existing API environment from the repository root. The browser requires the local production preview.

```powershell
$env:PYTHONPATH='scripts/research;apps/api/src'
apps/api/.venv/Scripts/python.exe scripts/research/export_replay_support.py
apps/api/.venv/Scripts/python.exe scripts/research/verify_perp_gaps.py
& ./scripts/run-logged.ps1 -Command 'node scripts/e2e/analyze-matrix.mjs --perps && node scripts/e2e/phase25-evidence.mjs' -Log artifacts/no-trade-final-matrix.log -Wait
apps/api/.venv/Scripts/python.exe scripts/research/analyze_audit.py artifacts/no-trade-final-matrix.log
```

The release passed 166 frontend tests, 29 targeted API tests, all 44 browser selections and evidence-table checks at widths of 1440, 768 and 390 pixels. The browser stores ordinary snapshots and submits no trades.
