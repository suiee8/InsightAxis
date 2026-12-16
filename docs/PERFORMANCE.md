# Dashboard performance

Measured on Windows with Node 24, a production Next.js build, headless Edge
and Lighthouse 13.7.0. The baseline uses the Step 5 web code at a77e909.
The comparison uses the Step 6 demo build on the same host and loopback port.
Scores are individual lab runs, with the desktop preset and default mobile
emulation. The dashboard used an isolated empty snapshot. Screenshot fixtures
supply illustrative quotes only after the Lighthouse runs.

| Measure | Before | Final | Budget |
| --- | ---: | ---: | ---: |
| Largest browser JavaScript file, bytes | 430,963 | 204,414 | <250,000 |
| Largest compressed JavaScript file, gzip bytes | 105,735 | 64,548 | Informational |
| Lighthouse desktop performance | 97 | 100 | ≥92 |
| Lighthouse mobile performance | 77 | 98 | ≥90 |
| Desktop total blocking time | 140 ms | 0 ms | Informational |
| Mobile total blocking time | 1,100 ms | 160 ms | Informational |
| Mobile largest contentful paint | 0.9 s | 1.5 s | Informational |
| Desktop largest contentful paint | 0.4 s | 0.6 s | Informational |
| Desktop cumulative layout shift | 0 | 0.033 | Informational |
| Mobile cumulative layout shift | 0 | 0 | Informational |
| Warm web quote snapshot p95 | 7.54 ms | 8.42 ms | <300 ms |
| Cached API candles p95 | No separate baseline | 24.58 ms | <300 ms |

The snapshot and cached candle paths are separate. The web measurement reads a
verified demo JSON file on loopback. The API measurement uses signed FastAPI
test requests for 100 historical one-minute bars, a synthetic venue and an
in-memory candle store. It verifies that no additional provider range fetch
occurred. Each uses five warmups and the 48th fastest of 50 sequential reads.
The backend implementation was unchanged and measured once. This covers one
cached backend endpoint, without a tunnel, real network latency or concurrent
users. Other endpoints and physical phones remain unmeasured.

The build splits chart and renderer modules. Small screens avoid startup work
for the interactive sculpture and animated heading. Earlier mobile iterations
scored 88 and 81. The final build removes duplicate image preloading and
simplifies SVG paths. Timings depend on CPU load. The paint and desktop layout
metrics above regressed despite the higher overall scores. Track these in
future releases and repeat on representative hardware before making a service
commitment.

## Reproduce

1. Use an isolated checkout with dependencies installed. Set APP_MODE and
   NEXT_PUBLIC_APP_MODE to demo, APP_ORIGIN to http://127.0.0.1:13762 and
   NEXT_TELEMETRY_DISABLED to 1. Keep credentials and production data out.
   Run `npm run build` at the root.
2. Set CHROME_PATH to the browser executable and IA_LH to the local Lighthouse
   CLI JavaScript entry point. Run `node scripts/finish-benchmark.mjs --review`.
   The harness starts its own loopback server. IA_FIXTURE_BUILD can point at an
   isolated build root. Without IA_LH it skips Lighthouse. The optional
   `--mobile` flag limits Lighthouse to the mobile preset.
3. With the API environment active, run
   `python -m pytest -q -s tests/test_cached_budget.py` from apps/api.

The browser review checks the tour, shortcut dialog, palette, phone layout,
404 response and app assets. It writes local screenshots to a fresh temporary
directory. Never submit raw browser profiles or performance traces.
