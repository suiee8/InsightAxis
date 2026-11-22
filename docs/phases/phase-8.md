# Phase 8: performance, accessibility, hardening

## Phase 8 list from earlier phases

| ID | Item | Result |
| --- | --- | --- |
| P8-1 | Standalone latency run, n >= 300, nothing else running | **p50 15.1 ms, p95 24.1 ms, n = 404**, Binance BTC/USDT 1m, Docker stack, headless Edge. Conditions: no test suite, build or other Playwright job running; an 8 GB Core i5-1235U laptop; the machine's own Edge had 26 idle background processes (not controlled); containers at 0.0% (web) and 0.3% (API) CPU before and 12.7% (API) at the end. Written to `artifacts/e2e/latency.json` by `scripts/e2e/latency.mjs`. The earlier smoke figure (p95 up to 279 ms) came from runs right after other browser jobs |
| P8-2 | Local access protection for the API | Done: see `docs/security.md`. 14 new API tests plus 6 web tests, and the Docker run |
| P8-3 | Pattern overlays on a touch phone | Done with real touch events (CDP): layers switch on by tapping, overlays draw (19% of chart pixels change), the list fits a 390 px screen, a finger drag pans the chart, a two-finger spread zooms it, the page still scrolls, the verdict card fits. Fixed on the way: three controls under 24 px (Add symbol, Reset, the footer and "Manage AI models" links) |

## Accessibility

axe-core 4.14 with the WCAG 2.0, 2.1 and 2.2 A and AA rule sets, on the dashboard (plain, and with patterns on and a verdict shown), Atlas, Collection, AI models (with a provider card), Alerts and Backtest (plain and with a result), each at 1440 px and 390 px. 14 pages states desktop and phone, all 0 violations in the final run.

Found and fixed:

- Scrollable regions without keyboard access: the pattern event list and every wide table now take focus and have a label.
- Names that did not contain the visible text (Atlas links, the provider "Up" and "Down" buttons).
- A primary button whose hover style made black text sit on a near-black background (contrast 1.1).
- Targets under 24 px (WCAG 2.2 target size).
- Contrast readings taken while the page-intro fade was running: the check now waits for it to finish. The Atlas stage code colour passes once the fade ends.

Keyboard: on Settings, Alerts, Backtest and Collection, every one of the first 28 or 29 tab stops shows a focus indicator.

Not covered by axe and not checked by me: screen-reader speech, the WebGL Atlas scene and the chart canvas (they have text alternatives in the page, not a description of the drawing), and the AAA 44 px target size (47 of 60 dashboard controls are under 44 px on a phone and all are at least 24 px).

## Performance

- Pages (localhost, Docker, cold browser context): largest contentful paint 116 to 304 ms, layout shift 0.007 to 0.078. All under 2.5 s and 0.1. I made the AI models page reserve its height after a first run measured 0.095.
- 100k-candle benchmark (`bench.mjs 100000`), run once: history loads in 51 s; panning near the live edge 58 fps, zooming out 38 fps (one frame 1.7 s while the window is rebuilt), panning far 46 fps; the tick-to-pixel p95 is 142 ms while 100k bars are loaded (n = 183), against 24 ms in the standalone run with the normal window. Heap 1.06 GB. Large histories work but are not smooth on this laptop. I did not change the chart code in this phase.

## Hardening

Access token, body limit, container hardening and the audit are in `docs/security.md`. Compose now runs both containers read-only with tmpfs scratch space, `cap_drop: ALL` and `no-new-privileges`. The token lives in a separate volume, read-only for the web container.

## Verified in this commit (measured)

| Check | Result |
| --- | --- |
| API | 291 pass, 5 skipped (network); ruff clean (after the last comment-only edits ruff was rerun, pytest was not) |
| Web unit | 101 pass; tsc and eslint clean |
| Agent, Elliott Wave engine | unchanged since their last runs (60 and 45 pass) |
| Browser Phase 8 against Docker | 47/47 |
| Browser Phase 3, 4, 5, 6, 7 and smoke against Docker | 32/32, 14/14, 21/21, 54/54, 40/40, 25/25 |
| Dependency audit | npm and pip-audit: no known vulnerabilities |

One Phase 6 run failed on a dropped connection while reading a 326 KB response ("other side closed") and passed 54/54 on the rerun. I did not find a cause. An earlier Phase 6 run failed because the first Analyze click came before the page had hydrated; the script now waits for that.

## Not verified, limits

- Web Push to a real browser and Telegram (see Phase 7).
- The token protects against other local processes and web pages. It does not protect against someone who can read the Docker volumes or the `.env` file.
- Screen-reader behaviour was not tested.
- The standalone latency figure is one run on one machine. Repeat it on yours with `node scripts/e2e/latency.mjs` while nothing else is running.
