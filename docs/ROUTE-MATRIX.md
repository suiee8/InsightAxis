# Route authorization matrix

Generated for the Step 7 review from the ten FastAPI routers, the Python permission
function and the two web proxy allow-lists. This is a policy inventory. Parameter
samples use 16, 32 and 64 hexadecimal characters and supported chain names.
A yes indicates an eligible route shape. Invalid IDs, unknown paths, invalid
bodies, stale sessions, rate limits and other endpoint checks can still deny
a request. No production requests were made to enumerate routes.

## Backend

All rows except GET /health require a signed internal request. Private-host
also requires a current session or a worker proof. Anonymous private requests
are denied except for health. Local mode uses the trusted signed service
identity without user roles. Demo has no backend. A dash means denied.
Fresh means a verified owner within five minutes. Exports require additional
verification. The proxy column shows potential direct browser forwarding via
/api/v1 or /api/ai. Internal means there is no direct catch-all mapping.
Application handlers can call these routes separately under their own policy.

| Method | Path | Member | Owner | Worker | Proxy |
|---|---|---|---|---|---|
| PUT | `/api/v1/ai/budgets` | - | fresh | - | ai |
| PUT | `/api/v1/ai/chain` | - | fresh | - | ai |
| PUT | `/api/v1/ai/chains/{task}` | - | fresh | - | ai |
| POST | `/api/v1/ai/complete` | - | yes | yes | internal |
| GET | `/api/v1/ai/env` | - | yes | - | ai |
| POST | `/api/v1/ai/env/import` | - | fresh | - | ai |
| GET | `/api/v1/ai/presets` | - | yes | - | ai |
| GET | `/api/v1/ai/providers` | - | yes | - | ai |
| POST | `/api/v1/ai/providers` | - | fresh | - | ai |
| DELETE | `/api/v1/ai/providers/{pid}` | - | fresh | - | ai |
| PATCH | `/api/v1/ai/providers/{pid}` | - | fresh | - | ai |
| GET | `/api/v1/ai/providers/{pid}/models` | - | yes | - | ai |
| POST | `/api/v1/ai/providers/{pid}/test` | - | fresh | - | ai |
| GET | `/api/v1/ai/status` | - | yes | yes | ai |
| POST | `/api/v1/ai/stream` | - | yes | - | internal |
| GET | `/api/v1/ai/usage` | - | yes | - | ai |
| GET | `/api/v1/alerts/events` | - | yes | - | v1 |
| POST | `/api/v1/alerts/fired` | - | - | yes | internal |
| POST | `/api/v1/alerts/push/subscribe` | - | yes | - | v1 |
| POST | `/api/v1/alerts/push/unsubscribe` | - | yes | - | v1 |
| GET | `/api/v1/alerts/rules` | - | yes | yes | v1 |
| POST | `/api/v1/alerts/rules` | - | yes | - | v1 |
| DELETE | `/api/v1/alerts/rules/{rid}` | - | fresh | - | v1 |
| PATCH | `/api/v1/alerts/rules/{rid}` | - | yes | - | v1 |
| PUT | `/api/v1/alerts/rules/{rid}/state` | - | - | yes | internal |
| GET | `/api/v1/alerts/status` | - | yes | - | v1 |
| POST | `/api/v1/alerts/test` | - | yes | - | v1 |
| POST | `/api/v1/backtest` | - | yes | - | v1 |
| GET | `/api/v1/backtest/strategies` | - | yes | - | v1 |
| GET | `/api/v1/candles` | yes | yes | yes | v1 |
| GET | `/api/v1/derivatives` | yes | yes | yes | v1 |
| GET | `/api/v1/evidence/health` | - | yes | - | v1 |
| GET | `/api/v1/evidence/live-venues` | - | yes | - | v1 |
| POST | `/api/v1/evidence/paper/claim` | - | - | yes | internal |
| POST | `/api/v1/evidence/paper/finish` | - | - | yes | internal |
| POST | `/api/v1/evidence/paper/watch` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/breakdown` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/calibration` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/comparison` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/paper` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/pool` | - | yes | - | v1 |
| GET | `/api/v1/evidence/stats/replay-breakdown` | - | yes | yes | v1 |
| GET | `/api/v1/heatmap` | yes | yes | yes | v1 |
| GET | `/api/v1/instrument` | yes | yes | yes | v1 |
| GET | `/api/v1/learning/attribution` | - | yes | - | v1 |
| POST | `/api/v1/learning/hypotheses` | - | yes | - | v1 |
| GET | `/api/v1/learning/overview` | - | yes | - | v1 |
| GET | `/api/v1/learning/quant` | - | yes | - | v1 |
| GET | `/api/v1/learning/quant/adaptive` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/adaptive/{action}` | - | fresh | - | v1 |
| GET | `/api/v1/learning/quant/assessment` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/automation/{command}` | - | fresh | - | v1 |
| GET | `/api/v1/learning/quant/automation/{view}` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/claim` | - | - | yes | internal |
| GET | `/api/v1/learning/quant/evidence` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/finish` | - | - | yes | internal |
| GET | `/api/v1/learning/quant/frame` | - | yes | - | internal |
| GET | `/api/v1/learning/quant/journal` | - | yes | - | v1 |
| GET | `/api/v1/learning/quant/manual` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/manual/{receipt}/{candidate}` | - | yes | - | v1 |
| GET | `/api/v1/learning/quant/research` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/snapshot` | - | yes | - | internal |
| POST | `/api/v1/learning/quant/track/{receipt}` | - | yes | - | v1 |
| POST | `/api/v1/learning/quant/warm` | - | yes | - | v1 |
| GET | `/api/v1/learning/shadow` | - | yes | - | v1 |
| POST | `/api/v1/learning/shadow/claim` | - | - | yes | internal |
| GET | `/api/v1/learning/shadow/cycle` | - | yes | - | v1 |
| POST | `/api/v1/learning/shadow/cycle/watch` | - | - | - | internal |
| POST | `/api/v1/learning/shadow/finish` | - | - | yes | internal |
| POST | `/api/v1/learning/shadow/promote` | - | - | - | internal |
| POST | `/api/v1/learning/shadow/study` | - | - | - | internal |
| GET | `/api/v1/learning/trials` | - | yes | - | v1 |
| POST | `/api/v1/learning/trials` | - | - | - | internal |
| GET | `/api/v1/learning/trials/{trial_id}/score/{verdict_id}` | - | - | - | internal |
| GET | `/api/v1/learning/verdicts/{verdict_id}` | - | yes | - | v1 |
| GET | `/api/v1/learning/weekly` | - | yes | - | v1 |
| GET | `/api/v1/ledger` | - | yes | - | v1 |
| GET | `/api/v1/ledger/breakdown` | - | yes | - | v1 |
| GET | `/api/v1/ledger/calibration` | - | yes | yes | v1 |
| GET | `/api/v1/ledger/comparison` | - | yes | - | v1 |
| GET | `/api/v1/ledger/paper` | - | yes | - | v1 |
| POST | `/api/v1/ledger/resolve` | - | yes | - | v1 |
| GET | `/api/v1/ledger/run-provenance/{run_id}` | - | yes | - | v1 |
| PUT | `/api/v1/ledger/{verdict_id}/annotation` | - | yes | - | v1 |
| POST | `/api/v1/ledger/{verdict_id}/risk` | - | yes | - | v1 |
| GET | `/api/v1/ops/status` | - | yes | - | internal |
| POST | `/api/v1/privacy` | - | fresh | - | v1 |
| GET | `/api/v1/quotes` | yes | yes | yes | v1 |
| PUT | `/api/v1/replay/dossiers/{upload_id}` | - | yes | - | internal |
| GET | `/api/v1/replay/runs` | - | yes | - | v1 |
| POST | `/api/v1/replay/runs` | - | yes | - | internal |
| GET | `/api/v1/replay/runs/{rid}` | - | yes | - | v1 |
| GET | `/api/v1/replay/stats` | - | yes | - | v1 |
| GET | `/api/v1/stats/generic-backtest` | - | - | - | internal |
| GET | `/api/v1/symbols/search` | yes | yes | yes | v1 |
| GET | `/api/v1/time` | yes | yes | yes | v1 |
| GET | `/api/v1/verdicts` | - | yes | - | ai |
| POST | `/api/v1/verdicts` | - | yes | yes | internal |
| GET | `/api/v1/verdicts/{vid}` | - | yes | yes | ai |
| GET | `/health` | public | public | public | health |
| WEBSOCKET | `/ws/v1/live` | - | - | - | internal |

For automation the allowed views are health, coverage, summary and diagnostics.
The commands are pause, resume and refresh. Adaptive actions are pause, resume,
restore and rollback. Chain tasks are verdict, chat and post_trade_review.
These named enum entries were checked separately against both policy lists.
The live socket and six legacy research methods with three dashes are not
authorized in private mode. This includes shadow promotion. Keep deny-by-default
and review feature compatibility before promising these capabilities.

## Middleware and web handler routes

GET /internal/ready is signed service-only readiness. POST /internal/session
also requires a separate authentication proof in private mode. Its operations
check time and replay state, then apply challenge, identity, session and
verification rules. Browser requests cannot address either endpoint through
the forwarding lists. No FastAPI service is deployed for demo.

The following table describes web access. A signed-in member includes an
owner unless the row specifically requires ownership. Private writes require
same-origin requests. Exports and sensitive owner operations require step-up.
Only the listed methods are application operations. Framework-generated HEAD
uses the GET handler. Automatic OPTIONS responses do not grant data access.

| Web route | Methods | Local | Demo | Private |
|---|---|---|---|---|
| /health | GET | public | public | public |
| /auth/google | POST | unavailable | unavailable | public login start, same origin |
| /auth/callback | GET | unavailable | unavailable | one-use login challenge and verified provider identity |
| /auth/verify, /auth/verify-profile | POST | unavailable | unavailable | member, bound challenge |
| /auth/signout, /auth/everywhere, /auth/renew | POST | unavailable | unavailable | current session for server change, sign-out may clear cookies locally |
| /auth/export | POST | unavailable | unavailable | fresh owner |
| /auth/personal-export | POST | unavailable | unavailable | fresh member, self only |
| /auth/personal-delete, /auth/browser-clear | POST | unavailable | unavailable | fresh member, self only, typed confirmation |
| /api/ai/[...path] | GET POST PUT PATCH DELETE | loopback allow-list | denied | owner, ai rows above, fresh for sensitive writes |
| /api/v1/[...path] | GET POST PUT PATCH DELETE | loopback allow-list | reviewed GET subset | v1 rows above, member market reads only |
| /api/analyze | POST | loopback | denied | owner |
| /api/chat | POST | loopback | denied | owner |
| /api/evidence/replay | GET POST | loopback | denied | owner |
| /api/phase12 | GET POST | loopback | snapshot GET only | owner |
| /api/replay | POST | loopback | denied | owner |
| /api/system-status | GET | loopback | demo status | owner |

No browser worker role exists. Workers authenticate directly on the signed
service boundary. Private anonymous users are denied every application API row.
The demo snapshot reader accepts quotes, symbols/search, instrument, candles,
heatmap, evidence/health, evidence/stats and evidence/stats/paper only for
known snapshot keys, plus /api/phase12. Live venues and alert events have
empty demo responses. Unsupported writes are refused.

## Navigation

Private public pages are /signin, /privacy, /terms and /risk-disclaimer.
The manifest, brand icons, Open Graph image, framework assets and alert worker
are public resources. Navigation to /, /about, /alerts, /atlas, /atlas/[slug],
/backtest, /collection, /data-health, /evidence, /learning, /methodology,
/planner, /privacy/manage, /settings, /settings/ai, /status and /trading
requires a session in private-host. This does not confer API permissions.
The privacy page checks membership again for private controls. Local and
demo page shells have no sign-in requirement. Demo hides writable settings.
/design redirects to /about and /atlas/specimens/* redirects to /atlas.
Unknown authentication actions and paths are not additional grants.
