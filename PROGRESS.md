# InsightAxis project status

## Current release

- The active markets are BTC and ETH on Binance USDT spot and gold and silver on Binance USDT perpetuals.
- The Dashboard uses the monochrome Crystal Observatory interface. Atlas combines the specimen archive with the market atlas and retains the BullStage visualization; the existing trading and research routes remain available.
- **Edge status is Unvalidated.** Evidence separates historical replays and prospective paper outcomes. The experimental calibration result remains available for review. [Evidence report](docs/EVIDENCE.md) · [Four-asset calibration](docs/FOUR-ASSET-CALIBRATION-RESULTS.md)
- The app supports local use, a hash-pinned read-only demo, and private hosting with Google sign-in and an email allow-list. [Deployment](docs/DEPLOYMENT.md)

## Phase 20 verified audit baseline

The real-data release audit covered 63 route and viewport cases, seven interaction checks and seven simulated service failures. It found zero scoped automated accessibility violations or horizontal page overflow. Production build, TypeScript checks, affected frontend tests and lint, and 42 backend security and ledger checks passed. Demo and private-host smoke checks passed. [Full audit](docs/SITE-AUDIT-2.md)

These figures document the Phase 20 release baseline; they are not a claim that the full audit was repeated after the later frontend redesign.

| Trading metric | Desktop | Mobile | Target |
| --- | ---: | ---: | --- |
| Lighthouse performance | 100 | 85 | ≥92 desktop, ≥90 mobile |
| Total blocking time | 4 ms | 157 ms | <150 ms |
| Cumulative layout shift | 0.0256 | 0.0151 | <0.05 |

## Remaining release work

- Improve mobile performance and blocking time, and reduce the two emitted JavaScript chunks above 250 kB.
- Verify hosted HTTPS, a real Google sign-in, and delivery with configured notification clients.
- Complete a screen-reader pass and keyboard checks across state-dependent controls. [Audit limits](docs/SITE-AUDIT-2.md#remaining-release-checks)

## Historical records

Research protocols, reports and provenance remain under [Evidence](docs/EVIDENCE.md) and [historical phase reports](docs/phases/). The detailed earlier engineering and verification ledger remains in [Git history](https://github.com/suiee8/InsightAxis/blob/d77cb4d03f40837f28c0b4884ca1eba9b23fca14/PROGRESS.md).
