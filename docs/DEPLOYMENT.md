# Deployment modes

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
2. Provision `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTH_SECRET`, `APP_ORIGIN` and `ALLOWED_EMAILS` on the web server. Use a randomly generated secret of at least 32 bytes encoded as text. The exact lowercase allow-list has no domain wildcard. Sign-out expires the local session. To revoke sessions globally, rotate `AUTH_SECRET`. Changes to the allow-list are checked on subsequent requests.
3. Use distinct randomly generated `IA_API_TOKEN` and `IA_MASTER_SECRET` values. The token is shared with the web service only. Mount the local data directory on the API service only. Keep encryption-key backups separate from database backups. Keep the API on loopback or an isolated container network without a published port. Disable AI requests to private URLs.
4. Build the browser with `NEXT_PUBLIC_APP_MODE` set to the target mode and set `APP_MODE` identically at runtime. The web service sends the internal token from the server. The authenticated browser uses the web server for REST. The browser subscribes directly to the public Binance spot and USD-M quote streams. Spot charts use direct market data, and metals charts use REST refreshes in private-host mode. Keep the internal relay and its token behind the web service. [Market transports](providers.md)
5. Terminate HTTPS at a trusted reverse proxy. Disable access logging of OAuth callback query strings. Preserve the public host and strip untrusted forwarded headers. On public traffic use rate and request size limits at the proxy as well as the API. Run both processes as unprivileged users with restricted storage access. Bind the web app behind the proxy. The default compose file is for local use. For private hosting, run the default file with the private override, using Docker Compose with reset-tag support.

```sh
docker compose -f docker-compose.yml -f docker-compose.private.yml up --build
```

## Demo

Build with `NEXT_PUBLIC_APP_MODE` and run with `APP_MODE` both set to demo. Start only the web process. Set `IA_DEMO_SNAPSHOT_FILE` to an operator-reviewed JSON object with `source` set to `demo`, an ISO UTC `publishedAt`, and a `routes` object whose keys are permitted API paths plus lexically sorted URL parameters. Set `IA_DEMO_SNAPSHOT_SHA256` to that fileâ€™s lowercase SHA-256. Keep private ledger records and credential values out of the snapshot. Unknown or unverified views report unavailable. Start the demo without provider keys, local database mounts or stats-worker access. `IA_ALLOW_DEMO_INDEXING` opts into indexing when both build mode and runtime mode are demo.

## API boundaries and checks

- In local mode, the backend deliberately exposes read-only health, clock, candles, instrument metadata, quote, symbol search, derivatives summaries and heatmap routes. Browser CORS lists exact origins. API paths for credentials, ledger, replay writes and alerts require the internal token.
- In private-host mode, the web gateway returns sign-in or 401 before serving protected pages and APIs. Only the sign-in flow, health and static assets are public. Unsafe browser requests must include the configured HTTPS Origin. FastAPI additionally checks the internal token for all private paths and WebSocket handshakes. The unauthenticated health response contains no paths or user data.
- Before serving traffic, inspect `/status` for verified series, latest completed candles, last stats publication and service health. Review the evidence receipt and approved-run binding through the documented read-only provenance process. Keep the spent holdout and raw research outside all deployment mounts. A reachable worker or recent candle is separate from validation.
- Test unauthorized reads, a wrong-origin write, sign-out, the actual HTTPS redirect and cookie attributes with an approved test Google account. Demo writes should return 403 across all mutation routes. Run a real Web Push delivery test if that channel is configured.
