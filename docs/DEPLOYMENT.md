# Deployment modes

For the private TLS listener, egress controls, key rotation and unresolved security blockers, follow [Runtime and release controls](RUNTIME-SECURITY.md). Private Compose publishes only HTTPS on loopback port 8443. Keep all traffic behind the VPN or trusted tunnel.


**Edge status: Unvalidated.** Deployment does not change the evidence, enable automated execution, or authorize access to a holdout.

| Mode | Network access | Data |
| --- | --- | --- |
| Local | Bind web and API to loopback | Exchange APIs and the existing local stores |
| Demo | Publish the web service only | Explicitly selected, hash-pinned, read-only JSON snapshot |
| Private host | HTTPS reverse proxy in front of the web service | Exchange APIs and authenticated server-side stores |

## Local development

Run `npm run preview` from the repository root. The launcher builds the production web app, starts the API, and prints both loopback URLs. Open **Status** in the browser to check feed freshness, evidence coverage and the last statistics publication. Use `npm run dev` for hot reload during development. See the [project README](../README.md#run-locally-without-docker) for prerequisites.

## Private host

1. In Google Cloud create a Web OAuth client. Register the exact HTTPS application origin followed by `/auth/callback` as its redirect URI. Do not include a wildcard domain. Give the app access only to the users who need it. [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
2. Restrict ingress to a zero-trust gateway or VPN. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and the exact HTTPS `APP_ORIGIN` on the web server. Provide the same random `AUTH_SECRET` (at least 32 random bytes encoded as text) and comma-separated `ALLOWED_EMAILS` to both web and API services. Set `WORKSPACE_OWNER_EMAIL` on the API to the explicitly approved owner of this deployment's existing journals and settings. That address must be in the allow-list. Other approved accounts receive market reads only. The private Compose override passes these settings to their respective services.
3. Use distinct randomly generated `IA_API_TOKEN` and `IA_MASTER_SECRET` values. The token is shared with the web service only. Mount the local data directory on the API service only. Keep encryption-key backups separate from database backups. Keep the API on loopback or an isolated container network without a published port. Disable AI requests to private URLs.
4. Build the browser with `NEXT_PUBLIC_APP_MODE` set to the target mode and set `APP_MODE` identically at runtime. The web service signs each internal request with its server-only key. Keep the API and cache unpublished. The authenticated browser uses the web server for REST. The browser subscribes directly to the public Binance spot and USD-M quote streams. Spot charts use direct market data, and metals charts use REST refreshes in both local and private-host modes. Keep the internal relay and its token behind the web service. [Market transports](providers.md)
5. Terminate HTTPS at a trusted reverse proxy. Disable access logging of OAuth callback query strings. Preserve the public host and strip untrusted forwarded headers. On public traffic use rate and request size limits at the proxy as well as the API. Run both processes as unprivileged users with restricted storage access. Bind the web app behind the proxy. The default compose file is for local use. For private hosting, run the default file with the private override, using Docker Compose with reset-tag support.

```sh
docker compose -f docker-compose.yml -f docker-compose.private.yml up --build
```

### Private session operations

The web server uses the [Google OpenID Connect authorization-code flow](https://developers.google.com/identity/openid-connect/openid-connect) with state, nonce and S256 PKCE. Only openid, email and profile are requested. Google is the only trusted issuer. The API binds each allowed email to its verified subject on first login. A different subject claiming the same address fails closed. Reassignment requires a reviewed migration. Never grant a replacement user access by changing the owner setting alone.

The browser receives HttpOnly, Secure, SameSite=Lax host-only cookies. Login challenges expire in ten minutes and can be consumed once. The API stores hashed session handles in SQLite. Multiple sessions are permitted. Sessions expire after 30 minutes without renewal and at most eight hours from authentication. Activity triggers renewal requests with rotation after 15 minutes. Use **Account → Sign out** to revoke this handle or **Sign out everywhere** to revoke all sessions of the same subject. These controls do not sign you out of Google. Removing an address from both allow-lists and restarting every replica revokes the removed user's sessions at API startup. Do not run multiple API replicas with independent session stores.

Use **Account → Verify identity** before changing credentials, budgets or global learning controls, exporting or deleting. The challenge binds the current session and subject. Elevation lasts at most five minutes from a verified recent Google authentication. Missing or stale `auth_time` leaves these actions locked. Test the actual tenant before enabling private deployment. Account selection, a newly issued token and verified email do not prove recent authentication or MFA. The allow-list has no runtime editor. Require fresh operator authentication and a reviewed configuration change at the deployment boundary.

The API stores pseudonymous login and authorization events in its private session database. Keep this volume private. Never restore old sessions with user data. Rotate session signing material in both services together. Secret rotation alone does not revoke opaque sessions. For emergency revocation take the deployment offline and invalidate sessions through an approved procedure before reopening. Disable callback query logging. Rate-limit at the trusted edge per client in addition to the shared 30-login-starts-per-minute ceiling.

The Next.js proxy handles navigation redirects. Private route handlers independently check sessions, authorization and exact write origins. The API rechecks human sessions or verifies a constrained worker credential. Login control messages use signed one-use requests. General service request signing and local-mode migration remain Step 2 work. Local single-operator mode does not use Google sessions. Never forward it publicly.

## Public market site

[InsightAxis](https://insightaxis.vercel.app/) runs on Vercel project **insightaxis** with root **apps/web** in **bom1**. The [production workflow](../.github/workflows/production.yml) stages the workspace manifests, packages, web sources and market registry from main. Keep a project-scoped `VERCEL_TOKEN` in the GitHub **Vercel production** environment. Leave Vercel Git auto-deploy disconnected. Run the workflow on main to retry a release. Set `APP_MODE=demo`, `NEXT_PUBLIC_APP_MODE=demo`, `NEXT_PUBLIC_LIVE_MARKETS=true`, `APP_ORIGIN=https://insightaxis.vercel.app` and the source revision in `IA_CODE_COMMIT` at build and runtime. Omit snapshot files and private credentials.

The public site reads Binance spot and USD-M futures data. Quotes and open charts refresh every five seconds. Planner and chart analysis use completed candles, with no private API or model access. Verify that quote timestamps advance and that `x-ia-source` is `binance`. Check the latest daily close in Planner and compare each market read with the most recent completed bar.

## Offline demo

Leave `NEXT_PUBLIC_LIVE_MARKETS` unset. Build with `NEXT_PUBLIC_APP_MODE` and run with `APP_MODE` both set to demo. Start only the web process. Set `IA_DEMO_SNAPSHOT_FILE` to an operator-reviewed JSON object with `source` set to `demo`, an ISO UTC `publishedAt`, and a `routes` object whose keys are permitted API paths plus lexically sorted URL parameters. Set `IA_DEMO_SNAPSHOT_SHA256` to that file’s lowercase SHA-256. Keep private ledger records and credential values out of the snapshot. Unknown or unverified views report unavailable. Start the demo without provider keys, local database mounts or stats-worker access. `IA_ALLOW_DEMO_INDEXING` opts into indexing when both build mode and runtime mode are demo.

## API boundaries and checks

- In local mode, only the web tier is published on loopback. Local apps with access to the web origin share the operator identity. Never publish local mode through a tunnel. Only minimal GET /health is public on FastAPI.
- In private-host mode, the web gateway returns sign-in or 401 before serving protected pages and APIs. Only the sign-in flow, health and static assets are public. Unsafe browser requests must include the configured HTTPS Origin. FastAPI additionally checks a short-lived request signature for all private paths and WebSocket handshakes. The unauthenticated health response contains no paths or user data.
- Before serving traffic, inspect `/status` for verified series, latest completed candles, last stats publication and service health. Review the evidence receipt and approved-run binding through the documented read-only provenance process. Keep the spent holdout and raw research outside all deployment mounts. A reachable worker or recent candle is separate from validation.
- Test unauthorized reads, a wrong-origin write, sign-out, the actual HTTPS redirect and cookie attributes with an approved test Google account. Demo writes should return 403 across all mutation routes. Run a real Web Push delivery test if that channel is configured.

## Signed service requests

Use the current web and API builds together. Keep the two clocks within 30 seconds. Only the service pair should be able to read the signing key. The API records random nonces in a dedicated SQLite database for 65 seconds to reject duplicate requests after restarts. Keep this writable and on the same private volume for all processes. An invalid existing token file stops startup. Replace it through an operator-managed rotation before restarting both tiers. Old direct bearer clients are incompatible.

The web server binds method, path, query, body digest and session or worker credentials to each HMAC. This authenticates requests but provides no transport confidentiality. Use loopback or a private, trusted network and protect any cross-host hop with TLS. The pinned historical replay service is separate from the current API. Never share that service, its recorder, or the API through a public tunnel. Do not run concurrent writers against a single research store.

Leave IA_TRUST_EDGE_IP unset unless the only path to the web tier is a trusted proxy that overwrites X-Real-IP with the validated client address. Otherwise callers share one web budget. Configure per-client edge limits including login, maximum header/body sizes and slow-client timeouts. Web request and job quotas are process-local. FastAPI also limits its direct peer and private sessions by subject. Scale-out requires shared quotas.

REST and WebSocket exchange destinations used by CCXT are restricted in outbound.py. Provider traffic uses a separate HTTPS host list, with local Ollama on loopback port 11434 only in local mode. Arbitrary compatible provider URLs and private LAN endpoints are disabled. Enforce network egress policy independently, including for SDK traffic outside these transports. Test real exchange, OAuth, Web Push and provider connectivity before deployment.

Replay, backtest and fitting work have bounded concurrency. Request timeouts cannot forcibly terminate already-running native computations. Keep OS and container CPU and memory limits in place. No model training decision, trading rule or evaluation threshold is changed by the scheduler.

### Remaining Step 2 verification

- The test client uses synthetic credentials. Test the live browser, signed web-to-API calls and background workers together on disposable data before release. Historical E2E scripts now use the web allow-list. Direct-only maintenance endpoints need isolated server fixtures.
- Confirm web socket limits, native library memory use and slow-client behavior under load. A single machine or service account compromise can bypass application controls.
- Strict request envelopes still carry variable nested engine payloads. The protected research implementation and its internal SQL are outside this change. Review these separately before claiming complete schema or query coverage.
- Legacy replay builds remain independent. Keep the pinned runtime isolated. Verify interoperability with the signed build on synthetic data without touching historical evidence.
