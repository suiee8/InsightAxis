# Stage B engineering specification

No outcome trial, trade scoring, setup selection or forward sample. Carry the Phase 5H ledger of 843 slots unchanged. All Stage C trials and reruns require registration before evaluation with 20,000 shuffles plus the identity and cumulative Holm.

Use only completed UTC bars from the verified January 2020 to December 30, 2026 historical minute archive. A missing or inactive minute invalidates its enclosing bar and restarts the ATR warmup and provisional leg. Never fill a gap. Only 240 minutes held at most 1,440 minutes and 1,440 minutes held at most 7,200 minutes. Entry exactly 60 minutes after close. Hold clock starts at entry.

Match Stage A. Wilder ATR seeded with 14 true ranges. Track the high first starting on the first ready bar, take the earliest equal extreme, confirm at a closing reversal of at least twice current ATR, then seek the opposite extreme from the next bar. One confirmation per close. Never emit an event before its confirmation. Keep the extremum and confirmation times distinct. Discard provisional legs on gaps and retain all earlier confirmed records.

BTC and ETH together are the only decision pool. Gold and silver are separate descriptive series with a two-calendar-year minimum for consideration. Never infer eligibility using future rows. No indicators or extra filters. Lock each setup and market from accepted signal through pending entry and actual exit or timeout. Reject overlap across sides and settings within a shared book. Independent trials use isolated books. Verify infrastructure with bar-by-bar, batch and truncated prefix comparisons on Colab. No live model changes.
