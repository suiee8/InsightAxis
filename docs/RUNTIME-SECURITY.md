# Runtime and release controls

Step 4 is a local implementation. The release is blocked. This document describes the intended deployment and the checks still required.

## Choose one mode

- Local is a single trusted operator on a loopback web port. Use the base Compose file. The API and optional cache have no host ports. Do not publish local mode. A local process with access to the web service shares the operator's authority.
- Demo runs the web process alone with matching demo build and runtime modes. Mount only the approved snapshot. Keep service credentials, API access and private volumes out of the process.
- Private hosting uses both Compose files. Set IA_ENV to production, build and run in private-host mode and keep the machine behind a VPN or a zero-trust connector. Route only the HTTPS origin to the loopback listener on port 8443. Set IA_HOST to its DNS name and APP_ORIGIN to the matching HTTPS origin. Configure the Google redirect URI for /auth/callback on that origin. Preserve the Host header and validate the certificate when connecting to the origin. Never enable an insecure TLS bypass on the tunnel.

Supply IA_TLS_CERT_FILE and IA_TLS_KEY_FILE as paths outside the checkout to the certificate chain and matching key. Compose mounts these only into NGINX. Ensure the non-root ingress UID can read them and other accounts cannot. Use the packaged ingress configuration. The earlier Caddyfile is inactive. The service uses externally provisioned certificates. Monitor expiry and replace them before expiry. Set the VPN or connector to enforce pre-authentication, rate limits and timeouts. The default web IP budget stays shared when a validated client IP is unavailable. No public backend, recorder or administrative ports are required.

Use a secrets manager to inject environment variables at process creation. Never put values in build arguments, browser configuration, shell history, support tickets, Compose output or CI artifacts. Avoid unfiltered inspect, config, exception or access logs. Use only the quiet form of Compose validation. The base API no longer loads every variable from a host environment file. Explicitly map additional approved settings if required.

## Credential provisioning and rotation

Generate at least 32 independent random bytes for each of AUTH_SECRET, IA_API_TOKEN and IA_MASTER_SECRET. Encode each in hex. Never reuse them. The web tier receives only the first two and its own Google credentials. The API receives all three. The startup checks reject common weak values but cannot establish randomness. Google client secrets must come from the registered Google client. Require fresh operator authentication for key changes. Keep an encrypted backup of the master key separate from the data backup.

1. Drain traffic and workers. Record an audit event without values. Verify a restorable backup before a key migration.
2. For a service or session key change, replace both copies together. Revoke all sessions through the supported operation before rotation or retire the old session database under an approved maintenance plan. Restart both services, confirm old requests are denied and sign in again. Rotating AUTH_SECRET alone does not revoke every stored session.
3. For Google credentials, register the replacement first, deploy it, verify a complete sign-in and then revoke the old credential. Rotate provider credentials individually through the owner settings page with fresh verification. Validate the new credential before provider-side revocation. For a suspected compromise revoke immediately.
4. Provider records use AES-GCM with provider IDs as associated data. Changing only the master secret makes existing encrypted records unreadable. There is no bulk rekey command. Prepare replacement credentials for every provider with the owner, take an offline encrypted backup and switch the API secret while isolated. Re-enter the replacement keys through authenticated settings. Verify every provider before reopening. If verification fails, restore the matching backup and key together. Never mix old and new ciphertext during rollback.
5. For TLS, stage a matching key and chain, recreate ingress, check the name, chain and expiry from the trusted connector, and retire the previous certificate. Retain recovery material only according to the approved backup policy.

## Network and browser controls

Only the egress gateway joins the application backend and the outbound network. It accepts CONNECT for explicit service names and ports, rejects non-public DNS answers and connects to the checked numeric address. TLS remains end to end. Keep the host egress policy in place as well. The gateway does not inspect encrypted content, prevent misuse of permitted hosts or defend against host compromise. Verify provider, exchange, push, Telegram, Google and market WebSocket traffic in staging. Proxies that do not support WebSockets may reduce feed coverage. Synchronize policy changes in deploy/egress.py and the application destination checks. A provider configured by IP, a LAN endpoint or Docker-host Ollama is outside the container policy.

Web pages are rendered on request so Next can propagate a fresh script nonce. Inline event handlers are forbidden. Framework bootstrap scripts require the nonce. Chart and React style attributes remain allowed. Trusted Types is report-only until incompatible sinks are addressed. Third-party scripts and styles are not loaded. Require integrity hashes and a CSP review before adding any externally hosted static resource. Existing chart settings, drawings, journals and notification preferences stay in the browser. Risk calculator inputs now use tab storage. Existing persistent records were not deleted. Clear site data only with the user's authorization.

New push registrations use /alerts/ and cannot intercept other routes. The prior /sw.js remains a notification-only compatibility handler for existing subscriptions. Neither handler caches pages or accepts navigation URLs from payloads. Turn push off and back on from Alerts to switch an existing subscription. Browser push can outlive a signed-in session. Revoke subscriptions and browser notification permission when retiring a device.

## Supply chain and GitHub administration

CI uses locked workspace installs, hashed Python exports, full-SHA workflow actions, read-only repository access by default and a separate CodeQL job with permission to write security events. Runtime image and scanner tags still need independent digest verification before promotion. Restrict who can edit workflows, require review of pinned version changes and do not provide deployment secrets to pull request builds. Keep scanners current and check their provenance.

The dependency job fails on known vulnerabilities. Do not suppress advisories to produce a passing result. CycloneDX image reports are retained for 14 days. Licence checks screen identified application packages only. Keep attribution and bundled third-party notices, including Numba's vendored notices. Review operating system packages, native libraries, copyleft terms and distribution obligations separately. Licence screening is not legal clearance.

The following settings require GitHub administrator access and were not applied or confirmed here.

- Enable Dependabot alerts and security updates, secret scanning, push protection and security alert notifications. Verify availability for the repository plan.
- Protect main with required pull requests, independent reviews, dismissal of stale approvals, resolved conversations, no deletions, no force pushes and restricted bypass. Require the tests, dependencies, static, runtime and both language-specific CodeQL checks after their first run.
- Require code scanning results on protected branches. Restrict actions to approved sources and require full commit SHA references. Keep default workflow permissions read-only. Independently verify effective rules and record any unsupported features.
- Branch protection may prevent a direct push of main. Resolve that with the owner before release. Never bypass the rule or force-push.

## Local verification and open blockers

- A clean temporary npm install with lifecycle scripts disabled and a production private-host build succeeded. The local browser harness exercised real nonce headers, the sign-in accessibility check, simulated Google authorization, signed API session storage, authorized reading and logout. The fixture uses an isolated HTTPS listener and synthetic identity.
- npm audit reported zero findings and npm signature verification passed. OSV and hashed pip-audit identified the same four advisories on orjson 3.13.0. The registry listed no fixed release at review time. See [PYSEC-2026-4403](https://osv.dev/vulnerability/PYSEC-2026-4403), [4404](https://osv.dev/vulnerability/PYSEC-2026-4404), [4405](https://osv.dev/vulnerability/PYSEC-2026-4405) and [4406](https://osv.dev/vulnerability/PYSEC-2026-4406). Network JSON, AI service, alert, session, relay and logging paths now use the standard library wrapper. Research, ledger and provenance code still uses orjson. This includes potentially untrusted data. Keep deployment blocked until an approved fix is available and regression-tested. Do not change fingerprints or evidence rules as a workaround.
- Local lockfile SBOMs contain 67 web and 62 API components. The Python licence check uses matching installed metadata plus four version-specific Linux wheel reviews against the lock hashes. The reports are regenerable under artifacts/security-step4. Include image-level results before sign-off.
- At the initial runtime review, both Compose files passed quiet configuration validation. Actionlint passed. Docker's Linux daemon was unavailable. Image builds, TLS ingress, real outbound policy, runtime licence inventory, Trivy, remote CI, CodeQL, Semgrep, Gitleaks, full page accessibility and ZAP still require execution. Live Google tenant behavior and external provider availability remain unverified.
- See [remediation verification](SECURITY-REPORT.md) for subsequent results. No completed scan establishes immunity from future vulnerabilities.

## Proposed release security policy

The maintainer should triage critical dependency findings within 24 hours and
high findings within 72 hours. Target remediation or containment within 48
hours for critical findings, seven days for high, 30 days for medium and 90
days for low. Active incidents require immediate containment. Track the affected
revision, exposure, owner, due date and confirming scan privately. Review any
exception independently and give it an expiry date. The operator must confirm
these targets and assign contacts before relying on them.

Separate devices may hold concurrent private sessions for one approved
identity. Rotation replaces the current handle without restarting the absolute
lifetime. Revoke all sessions on device loss or suspected compromise. Verify
denial on every device after account removal. No per-person cap is enforced.
Private access to the backend WebSocket remains denied. Any future browser
stream needs a short single-use ticket bound to an authorized HTTPS session,
origin validation and disconnection on session expiry or revocation.

### Custody and rotation inventory

| Material | Custodian and purpose | Recovery action |
|---|---|---|
| Google client secret | Identity administrator, OAuth token exchange | Replace at issuer and update private web. Verify callbacks and MFA. |
| Session secret and handles | Workspace operator, keyed proofs and database-backed login | Rotate web and API together. Revoke sessions and outstanding challenges. |
| API credential | Workspace operator, signed service requests | Rotate both ends. Verify the old proof is refused. |
| Master secret | Workspace owner, HKDF-SHA256 and AES-256-GCM provider encryption | Follow the isolated replacement and backup procedure above. |
| Provider and notification tokens | Account owners, issuer-specific credentials | Revoke at source and replace through approved settings or protected injection. |
| VAPID key | Notification operator, P-256 Web Push identity | Replace separately from ephemeral encryption keys and renew subscriptions. |
| TLS key and certificate | Network administrator, private HTTPS | Replace as a pair. Verify chain, hostname and renewal alarm. |
| Backup protection | Recovery custodian, external encrypted storage | Keep recovery material separate. Prove recovery in isolation. |

Record the responsible person, backup contact, issuance, last rotation,
expiry and next review outside the repository. Never record credential values
in the inventory. Review access after personnel or host changes. Follow
[incident operations](OPERATIONS.md) on suspected disclosure.

Private hosting requires the [service certificate bundle](PRIVATE-TRANSPORT.md).
The default development stack still uses HTTP within a single host. Private
Compose uses a mutually authenticated web relay, signed requests over HTTPS
to the API and a TLS-only outbound gateway. The development configuration is
not a fallback when a private service fails. Verify the deployed firewall,
issuer restrictions and all independent monitoring or remote access paths.
