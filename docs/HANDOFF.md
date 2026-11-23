# InsightAxis handoff

Written 2026-11-22 from memory of the work and from reading git and the docs. Nothing was run to write it (no tests, builds or browser suites). Anything I am not sure of is marked "unsure".

## 1. Git state (before this file's own commit)
- Branch: `main`. Remote: `https://example.invalid/original-repository` (private; checked only by an anonymous API request returning 404, not on the repo page).
- Working tree: clean. No uncommitted or untracked files. Ahead of origin: 0 (`a7721c1` was pushed on request and a fetch confirmed it). This file adds 1 unpushed commit.
- Last 8 commits:
```
a7721c1 Phase 9.2: limits and daily budgets enforced before every model call, usage counted, task models and chains, streaming chat ...
934dc60 Phase 9.4b: replay uses each higher timeframe's own history, ETH 1h and BTC 4h replays reported in full, negative-expectancy warning ...
16bc8b5 Phase 9.4: replay of the engine-only verdict with a 30% out-of-sample hold-out, setup labels, ledger breakdowns and calibration curve ...
7557f28 Phase 9.1: full verdict (six-level bias, confidence 0-100 uncalibrated, per-timeframe table, scenarios, entry zone and TP1-TP3 ...)
29934c0 Acceptance table, README Docker note, closing PROGRESS
52914c0 Longer uv download timeout for slow connections (Docker build and npm run dev)
f439f84 Token tests: look in an empty directory so a real data/api.token cannot change the result
43e1bbd Closing fixes: README rewrite and large-history limits, token lookup without Docker, loopback-only dev and start
```

## 2. Done and committed
| Phase | Commits |
| --- | --- |
| 1 Shell, streaming indicators, history API, browser-direct live feed | 3257133, 8459f49, dd7c5ac, 0ff2079, c46dd02, 787fccd (from PROGRESS.md) |
| 2 Providers, DuckDB store, search, relay, backfill | fb2f0f9, 48edd9b, 17874a2, 02a3ea9 |
| 3 Indicators, TA-Lib parity, drawing tools | 0b1fbef, 7a9ae93, 0fe4360 |
| 4 Structure and pattern engines | ba55665 (unsure whether other commits belong to it) |
| 5 Order flow, Elliott Wave engine | d509d40; Docker fix 74f9af4 (unsure about the merge 6ca11b1 and "Initial commit" 0a57e1b, which come from the remote) |
| 6 Analyst agent, validator, BYOK settings | 86c2d81; follow-up e25038d (master-secret warning, loopback-only port test) |
| 7 Ledger, calibration, backtest, alerts | 223ab62 |
| 8 Access token, hardening, accessibility, performance | a40dc5e |
| Closing tasks (README, token lookup, acceptance table) | 43e1bbd, f439f84, 52914c0, 29934c0 |
| 9.1 Full verdict, overlay, position size, log/percent scale | 7557f28 |
| 9.4 Replay, breakdowns, calibration curve, verdict-card stats | 16bc8b5 |
| 9.4b Review fixes: own higher-timeframe history, 3 more replays, negative-expectancy warning | 934dc60 |
| 9.2 Limits and budgets, task models and chains, streaming chat, privacy, presets, env import | a7721c1 |

Reports: `docs/phases/phase-N.md`. Verification ledger: `PROGRESS.md`.

## 3. Remaining
- **9.3** (not started). Not defined in `docs/phases/phase-9.md`. From my notes of the approved proposal (exact wording: unsure): more chart patterns (triple tops/bottoms, wedges, flags/pennants, channels, cup and handle, range breakouts), a 0-100 pattern quality score, candle strength and context filters, per-asset hit rates taken from replay.
- **9.5** (not started). Also not defined in `phase-9.md`. From my notes (wording: unsure): multi-chart layouts 1/2/4 with sync, saved layouts, bar-replay mode, compare overlay, volume profile.
- **9.6**: no definition anywhere in the repo or in anything I saw. Ask the user before building it.
- Order the user set: 9.3, then 9.5, then 9.6.
- Half-finished or uncommitted work: none.
- Instructions from the user's last message:
  - (a) "Chat shows answers as 'unchecked' while streaming and replaces them with a clear warning on validation failure, with browser tests": **NOT done**, and I have no record of receiving this instruction. Current behaviour: the answer streams with no marker, and after it finishes the "Check this answer" note is added if the check found a typed number, an unknown fact or probability wording (`packages/agent/src/chat.ts` `checkChatReply`, `apps/web/src/components/dashboard/AskPanel.tsx`, `apps/web/src/server/chat.ts`). The text is not replaced.
  - (b) Push the local commits: **done** (`29934c0..a7721c1`, confirmed after fetch).

## 4. Known bugs, flaky tests, limits
- `scripts/e2e/smoke.mjs`, check "Coinbase streams through the backend relay": failed once in 9.2 (24/25) and passed on rerun. Live-network timing; cause unsure.
- `scripts/e2e/smoke.mjs` tick-to-pixel (100 ms) check has missed the bar when started right after other browser jobs (noted in PROGRESS.md). `scripts/e2e/latency.mjs` is the latency record and was not rerun in 9.x.
- `scripts/e2e/phase9-1.mjs`: the six plan and position-size checks only run when some listed market has a plan at that moment. They did not run once (25/25 then) and ran in the last run (31/31).
- `scripts/e2e/phase6.mjs`: failed once on a dropped connection earlier (rerun passed).
- Phase 7: real push delivery and Telegram were never verified (headless Edge refused push registration, no bot). The user said to skip them.
- Replay blocks the web server's event loop for about 40 s per 2,000 bars (`apps/web/src/server/replay.ts`, one at a time in `app/api/replay/route.ts`). The store request retries once after a dropped keep-alive connection.
- Replay has no order book, funding or macro history; verdicts replayed without them.
- Streamed chat tokens are estimates (4 characters per token); streamed answers are checked only after they finish.
- Test connection tests the verdict model only, not a separate chat model. Long-context check (about 6,000 tokens) is not a measure of maximum context.
- Environment import was only seen as its empty state in the browser; the import path is covered by unit tests (`apps/api/tests/test_ai_limits.py` `TestEnvImport`).
- Lighthouse (Phase 8 closing run): desktop 99, mobile 65-78 (from memory of that run; see `docs/acceptance.md`; unsure of the exact current numbers).
- Tool and shell quirks: tool output is sometimes empty, so read the log file after a sleep; `Add-Content` with non-ASCII corrupts characters (use `[IO.File]::WriteAllText` with UTF-8 no BOM); commands whose text mentions a host and port can be blocked by the tool; `R` is a PowerShell alias, so do not name a helper function `R`.
- Docker: changing `apps/api/pyproject.toml` or `uv.lock` invalidates the dependency layer and the API image rebuild took over an hour on this machine's connection. Avoid touching them unless needed (ruff per-file ignores can go in a file-level `# ruff: noqa`).

## 5. Open decisions and risks
- **Third-party template licence in git history.** `docs/design/reference-template/` has no stated licence and is tracked and in history. Release blocker in PROGRESS.md: it must be removed from the whole history (`git filter-repo`) and replaced before the repo goes public. Until then the repo must stay private. Not done.
- **No real provider has ever been called.** All provider tests use mocks. Presets are documentation checks only. The user said they will test real providers and report the attempt log. Streaming and token-count formats are untested against real services.
- **Replay results are negative after costs** on BTC 1h, ETH 1h and BTC 4h, in sample and out of sample (`docs/phases/phase-9.md` 9.4b, `docs/phases/replay-results-9.4b.txt`). No engine change may be tuned against them.
- Confidence (0-100) and scenario weights are uncalibrated relative weights. "Strong" stays locked until the ledger's calibration gate opens (needs resolved live verdicts; none exist on a new machine).
- Rate-limit minute window is in memory and resets when the API restarts. Daily counts persist.
- Shipped budget defaults (200 requests and 400,000 tokens per UTC day) are my choice, not measured.
- GitHub Models is not a preset: GitHub retired it on 2026-07-30.
- Replay engine fingerprint changes whenever any engine constant or the higher-timeframe source changes; older runs then show "different engine version".
- Open question to the user: what is 9.6? Also whether the "unchecked while streaming" behaviour in 3(a) is still wanted.
- Unsure: whether `.kiro/` is tracked, and whether `artifacts/` is ignored (git status is clean with both present, so it is ignored or empty of changes).

## 6. How to run
Both paths: app at http://localhost:3000, API at http://localhost:8000 (health at `/health`). Ports are bound to 127.0.0.1 only.

**Docker**
```
docker compose up --build        # first build takes minutes
docker compose up -d             # later
docker compose down              # stop (down -v also deletes history and settings; never run it in a second clone, the project name is shared)
```
- API token: `docker exec insightaxis-api-1 cat /secrets/api.token` (test scripts read it through `scripts/e2e/_token.mjs`, or from `IA_API_TOKEN`).
- Master secret: `IA_MASTER_SECRET` from `.env` or the shell (generation command in `.env.example`). If unset, a random one is created in the data directory and Settings > AI models shows a banner (file name: unsure).
- Optional provider key variables are passed through from your shell if set (list in `.env.example`); InsightAxis sets none.

**No Docker**
```
npm run dev          # installs deps, API on 127.0.0.1:8000 with reload, web on 127.0.0.1:3000
npm run build; npm run start:api; npm start     # production-style, two terminals
```
- Everything it stores is in `./data` (git-ignored), including `data/api.token`. Master secret as above.

**Tests** (from the repo root unless noted)
```
npm test -w @insightaxis/indicators | patterns | ew-engine | agent | web
npm run test:api                                   # or: cd apps/api; uv run --frozen pytest -q
npx tsc --noEmit ; npx eslint src                  # in apps/web
cd apps/api; uv run --frozen ruff check src tests; uv run --frozen ruff format --check src tests
node scripts/e2e/<suite>.mjs                       # needs the stack running; Edge is used (IA_BROWSER=chrome for Chrome)
```
Browser suites: `smoke`, `phase3`, `phase4`, `phase5`, `phase6`, `phase7`, `phase8`, `phase9-1`, `phase9-2`, `phase9-4`, `latency`. Lighthouse: `scripts/lh-run.ps1`. Replay batch: `node scripts/replay-batch.mjs`.
Helpers: `scripts/vt.ps1 <dir> <out.txt> [filter]` (vitest summary), `scripts/run-logged.ps1 -Command "..." -Log <file> [-Wait -Tail n]` (long jobs; last log line is `exit=<code>`).

Last measured (Phase 9.2 commit): agent 103, web 125, API 354 pass and 5 skipped (network); browser smoke 25, phase3 32, phase4 14, phase5 21, phase6 54, phase7 40, phase8 47, phase9-1 31, phase9-2 40, phase9-4 35. Phase 7 ran before two small accessibility edits (see `docs/phases/phase-9.md`).

After browser suites, clean test data (verdicts, ledger, alert, replay and usage rows, and any mock providers) as the e2e scripts and PROGRESS.md notes describe.

## 7. Repo map
Folders:
- `apps/api` Python FastAPI service: market data, history store (DuckDB), AI providers, ledger, replay resolution, alerts, backtest.
- `apps/web` Next.js app: chart, verdict card, settings, backtest, collection pages and the server routes that call the API.
- `packages/indicators`, `packages/patterns`, `packages/ew-engine` deterministic engines. `packages/agent` the analyst: tools, packet, validator, engine-only verdict, replay, chat.
- `scripts` dev/start helpers and `scripts/e2e` browser suites. `docs` reports, security model, change order, design reference. `data` runtime files (git-ignored). `artifacts` local logs (ignored).
- `.kiro` agent steering (including the testing rule).

Ten key files:
1. `PROGRESS.md` phase status, release blockers, verification ledger.
2. `docs/phases/phase-9.md` everything about 9.1, 9.4, 9.4b, 9.2 and the rules.
3. `packages/agent/src/analyze.ts` orchestrates a verdict (tools, model or engine-only).
4. `packages/agent/src/validator.ts` what a model may write (placeholders only, no bare numbers).
5. `packages/agent/src/replay.ts` replay decisions and the engine fingerprint.
6. `apps/api/src/insightaxis_api/ai/service.py` providers, limits, test, chain, stream.
7. `apps/api/src/insightaxis_api/ledger/replay.py` outcome resolution, costs, 70/30 split.
8. `apps/web/src/server/analysis.ts` runs an analysis and attaches replay stats.
9. `docker-compose.yml` ports, read-only containers, token volume, env pass-through.
10. `docs/security.md` access token, body limit, origin rules.

## 8. Rules a new agent must follow
- **Honesty.** Report verified vs assumed vs decisions. Never mark anything verified unless it was measured in the commit being recorded. Say so when a check did not run.
- **No probabilities.** Confidence 0-100 and scenario weights are "relative weight, uncalibrated". Show frequencies only with their sample size. The validator rejects probability, odds and chance wording.
- **Validator rules.** A model writes words and `[[fact ids]]`; numbers come from tool facts. Bare numbers, unknown facts and unsupported claims are rejected. Never loosen it to make a test pass.
- **No tuning on replay.** Replay uses the engine-only verdict, never a model. Fix parameters before looking at results, keep the newest 30% out of sample and report it apart, include fees and slippage, show n, mark groups under 30 trades "insufficient data". Report every run, including bad ones. Any engine change needs a new fingerprint and fresh markets or periods.
- **No keys in git.** Do not ask for, store or commit provider keys. Keys are write-only and encrypted. `.env` is ignored. Check with `git ls-files` before committing.
- **Do not run passed tests again** unless files on their paths changed (ledger in PROGRESS.md).
- **Commit per sub-phase**, update PROGRESS.md and the ledger in the same commit.
- **Push only when the user asks.** Do not use destructive git commands (reset --hard, force push, filter-repo) without being asked.
- Scanner and licensed real-time stock data are out of scope. The repo stays private until the template blocker is cleared.
- Write plainly and briefly.
