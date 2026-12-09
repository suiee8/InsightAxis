# Security model

This is the original local-mode security record. For current demo and private-host boundaries, Google sign-in and the latest verification, see the [deployment guide](DEPLOYMENT.md) and [deployment threat model](THREAT-MODEL.md).

| Threat | Protection | Tested |
| --- | --- | --- |
| Another machine on your network | Docker publishes ports on `127.0.0.1` only | `test_compose_publishes_ports_on_loopback_only`, `phase8.mjs` reads the container's port bindings |
| A web page you visit tries to use the API | Writes need an allowed Origin (`IA_CORS_ORIGINS`); the API answers CORS for GET only; the web proxy checks Origin too | `test_origin_guard`, `phase6.mjs`, `phase7.mjs` |
| Another process on your machine calls the API on port 8000 | Every route that uses stored keys or changes data needs the `x-ia-token` header (`IA_API_TOKEN`, or a random token created on first start). The browser never has it: the web server adds it | `tests/test_security.py` (every protected route, 401 with no or wrong token), `phase8.mjs` against Docker |
| Your provider keys leak | AES-256-GCM at rest, write-only API, never in responses, logs, browser storage or the database file | `tests/test_ai.py`, `phase6.mjs` (mutation-checked) |
| A huge request exhausts memory | Body limit (`IA_MAX_BODY_BYTES`, default 1.5 MB), checked on the declared length and while streaming | `TestBodyLimit`, `phase8.mjs` (2 MB gives 413) |
| A malicious push endpoint or provider URL (SSRF) | Push endpoints must be a known browser push service over https. Provider URLs: metadata and link-local always blocked, plain http only for localhost, no redirects | `tests/test_alerts.py`, `tests/test_ai.py` |
| A compromised container | Read-only root filesystem, no Linux capabilities, no new privileges, non-root users, token volume read-only in the web container | `phase8.mjs` inspects the running containers |
| Vulnerable dependencies | `npm audit --omit=dev` and `pip-audit` on the locked runtime dependencies | run 2026-11-22: no known vulnerabilities |

Not protected, on purpose or for now:

- Market-data routes are open to anything that can reach the port, as before. They hold no secrets.
- Anyone with access to the Docker daemon can read the volumes (the token, the master key, the database). The master key sits next to the database unless you set `IA_MASTER_SECRET`.
- The token is a shared secret in a file. It is not rotated automatically. Delete `api.token` (or change `IA_API_TOKEN`) and restart to rotate it.
- Local mode is for a single user on loopback. Private-host mode requires an allow-listed Google account.
- The alert evaluator and the analysis run inside the web server, so the web container can use stored keys through the API. That is by design: it is the one component the token is for.
