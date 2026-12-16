# InsightAxis threat model and production plan

Phase 28 · Step 0 · 2026-12-16 · Reviewed source revision `77528a0`

**Release decision — private hosting is not cleared.** Google sign-in and the internal service credential solve different problems. The current private web proxy checks the session, but a backend request bearing the shared service token does not establish which person owns a record or may change it. Independent authorization, revocation and workload isolation are release blockers. Public access is limited to a separately built, reviewed read-only demo.

This is a source and configuration review. It does not measure exposure of a running host, verify a provider account, establish exploitability or certify ASVS compliance. The [ASVS checklist](ASVS-CHECKLIST.md) records the individual review decisions. The [deployment guide](DEPLOYMENT.md) describes existing operation. The target below supersedes less restrictive guidance for future production releases.

## Scope and invariants

- Protect the web client, Next.js application, FastAPI, jobs, notification delivery, identity exchange, deployment pipeline and persistent data. The protected boundary includes backup, export, import and recovery workflows.
- Preserve the engine, scoring, evidence gates, closed registry and holdout files, including `HOLDOUT_USED`. Never read evidence, recorder or holdout data directly. Use existing approved interfaces only. Use synthetic, isolated fixtures for verification, never production copies of these stores.
- Do not expose the backend, recorder, internal relay, databases or job workers directly. Never expose a local-mode process through a public tunnel. No public path may bridge to authenticated infrastructure.
- Do not log or print credentials, cookies, authorization codes, raw requests, private prompts or store contents. Redact before emission, including CI artifacts, exception traces and browser diagnostics.
- No trading execution or new model authority. A generated answer, imported file or market message cannot grant access, write a policy, invoke a side-effecting tool or authorize a release.
- Only regenerable outputs may be removed automatically. Obtain explicit approval before any other removal and use the Recycle Bin. Where a safe reversible mechanism is unavailable, block removal pending an approved procedure. The privacy design must distinguish user requests, reversible quarantine, backup expiry and irreversible erasure.

## Deployment decisions

| Mode | Intended access and trust | Required boundary and failure behavior |
|---|---|---|
| **Local**, default | One OS operator on an owned device. Browser uses loopback web only. Local origin alone is not proof of identity. | Bind to loopback. Establish an operator session through a one-use local bootstrap, with exact host and origin checks. Route API and streams through the web service. No LAN sharing, public forwarding or provider secrets in the browser. Require local re-verification for sensitive actions. |
| **Demo**, public | Anonymous users may view static UI and explicitly approved public snapshots. | Separate build, origin and runtime, with no application secrets, credentials, live providers, private mounts, background jobs, recorder access or persistent writes. Allow GET/HEAD for public assets and pages, minimal health and explicitly enumerated snapshot reads. Reject mutations and unknown APIs. A missing, out-of-policy, mismatched or corrupt snapshot must yield an unavailable view, never a live fallback. Label capture time and demo status. |
| **Private-host** | Access requires a zero-trust access policy or VPN **and** Google OIDC sign-in with an exact, verified, allowed email. Network admission never grants application rights. | Terminate TLS at a trusted edge. Only the web service is reachable through that edge. Keep API on loopback or a separate internal network without a published port. Keep recorder isolated behind approved interfaces. Enforce per-request identity, role, ownership and current session. Fail startup on missing or weak secrets, bad origin, empty allow-list or inconsistent mode. |

Production builds must declare matching client and server modes. Reject ambiguous configuration instead of starting a less protected mode. Keep demo and private credentials, origins, build artifacts and cache namespaces separate. The demo hash authenticates a selected byte sequence only when its expected value is protected. A separate public-field review must exclude personal records and credentials before publication.

**Current differences.** Local Compose publishes loopback API and web ports, and the local client can read market data from FastAPI. The private override removes the API port. The target also removes direct browser-to-API dependencies locally. Both modes require a functional web relay before tightening that boundary. The demo proxy restricts methods and paths, `server/demo.ts` checks the snapshot digest, web instrumentation skips workers in demo, and FastAPI refuses demo startup. Confirm these properties at the handler and deployment layers before relying on them. Do not treat an existing demo URL as proof of private-host security.

## Assets and handling

| Asset | Consequence of loss or modification | Required handling |
|---|---|---|
| API tokens, service signing keys, OAuth client secret, session secrets, master encryption key, notification credentials | Service impersonation, disclosure or account takeover | Separate per service, purpose and environment. Use env injection, Docker secrets or OS keychain. Restrict read access, rotate independently, never include in images, URLs, logs or exports. |
| AI provider keys and usage budgets | Billed abuse, unauthorized model access, data disclosure | Encrypt server-side with authenticated encryption. Bind ciphertext to the provider and owner. Display only configuration state. Restrict key changes and budget changes to authorized administrators with fresh proof. |
| Identity, login challenges, sessions, allow-list, roles, push endpoints | Persistent impersonation, privilege changes, misdirected notifications | Bind to issuer and subject. Store opaque session handle hashes, one-time challenges, expirations and revocations. Treat push endpoints as sensitive capabilities. |
| Journals, ledgers, saved recommendations, annotations, chat, user preferences, exports and backups | Personal information disclosure, unauthorized modification, loss of records | Enforce ownership and field minimization. Encrypt backups separately, limit retention, isolate restore drills and disable shared caching. |
| Evidence stores, recorder output, provenance, registry, holdout state, model versions, decision records | False conclusions, broken reproducibility, corrupted recommendations | Preserve existing read and write boundaries. Restrict approved workflows by workload identity. Protect provenance and reject untrusted substitutions. No direct inspection or implicit release authority. |
| Public snapshots, frontend bundles, dependency locks, builds, signing identities and CI artifacts | Tampered distribution or accidental production disclosure | Review public projection, trace builds to revisions, constrain dependencies and CI privileges, verify provenance before release. |
| Compute, storage, provider quotas, audit trail and availability | Cost escalation, service interruption, undetected abuse | Bound work, reserve capacity, redact events, protect logs and test recovery. |

## Actors and assumptions

| Actor | Capability and goal | Primary risks |
|---|---|---|
| Anonymous internet user or hostile website | Access public demo, initiate cross-site requests, consume resources or impersonate a user | T01, T02, T03, T07, T11 |
| Malicious signed-in user or stolen session | Submit valid-looking requests, access another user's data, alter settings, spend budgets or manipulate jobs | T01, T02, T06, T07, T12 |
| Malicious file or untrusted producer | Supply malformed, excessive, deceptive or out-of-scope content to an import, snapshot or restore process | T04, T05, T12, T13 |
| Compromised dependency, build account or CI action | Alter release contents, access secrets, change checks or publish an unreviewed artifact | T08, T09, T10 |
| Malicious LLM output, exchange payload or third-party response | Mislead users, inject active content, influence requests or exhaust parsing resources | T05, T06, T07, T12, T13 |
| Local malware, malicious operator or compromised host | Read memory or volumes, use an authenticated browser, change binaries or erase logs | T02, T08, T09, T10, T11 |

Assume public inputs are hostile, even when signed by an upstream provider. Trust the host kernel, operator-controlled deployment configuration, approved identity provider and release process only within their stated roles. A fully compromised host can observe decrypted data and active sessions. Application hardening cannot guarantee confidentiality in that case.

## Entry points and trust boundaries

| Crossing | Entry points and data flow | Control to verify |
|---|---|---|
| B1 · Browser to edge and web | Pages, assets, framework requests, route handlers, future server actions, manifest, service worker and push clicks | Exact origin and host, trusted proxy metadata, HTTPS, method rules, security headers, session checks, no private cache reuse |
| B2 · Browser and web to Google | Sign-in, `/auth/google`, `/auth/callback`, POST sign-out, issuer key and token exchanges | Fixed HTTPS endpoints and redirect URI, state, nonce, PKCE, verified claims, explicit login intent and one-use challenges |
| B3 · Web to API and relay | `/api/ai/*`, `/api/v1/*`, Analyze, chat, replay, system status, phase12, health and `/ws/v1/live` | Explicit method and path contract, signed workload identity, live actor and permission checks, bounded request and response handling |
| B4 · Web/API to workers and storage | Queue claims, settlement, fitting, backtests, alerts, automation, journal, replay submissions, imports, export and restore | Scope jobs to principal, purpose and object. Validate transitions and file provenance. Limit concurrency and isolate protected stores. |
| B5 · Service or browser to external services | Exchange HTTP and WebSocket traffic, AI requests and streams, Google, Telegram, Web Push and delivery endpoints | Per-purpose destination policy, TLS, minimal payload, bounded responses, strict parsing. No internal credential or session forwarding. |
| B6 · Build and operator to runtime | Source control, package installation, images, environment, reverse proxy, snapshots, backups and logs | Pinned builds, least privilege, isolated networks, separate secret custody, reviewed publication and restore |
| B7 · Untrusted content to rendered output | Provider text, exchange labels, imported data, charts, errors, downloads, notifications and browser storage | Plain text or sanitized content, contextual escaping, safe filenames, fixed destinations, limited retention and logout cleanup |

The web route inventory at this revision includes `/api/ai/[...path]`, `/api/v1/[...path]`, `/api/analyze`, `/api/chat`, `/api/evidence/replay`, `/api/replay`, `/api/phase12`, `/api/system-status`, `/auth/[action]` and `/health`. Wildcards require enumeration of allowed downstream operations. No server action directive was identified in the reviewed web source. Include future actions, framework routes, automatically added methods, docs, metrics and upgrades in the generated Step 7 matrix.

## Target authorization policy

Deny by default. Evaluate method, mode, authenticated actor, role, object owner, permitted fields and freshness. A missing or ambiguous owner denies access. Do not silently assign existing shared records to the first person who signs in. Require an operator-approved ownership mapping before enabling private multi-user access.

| Principal | Permitted | Explicitly excluded |
|---|---|---|
| Anonymous | Public demo projection only. Private edge admits only minimal readiness, static assets and sign-in bootstrap for unauthenticated visitors within the network boundary. | Private reads, job execution, subscriptions, writes and internal endpoints |
| Signed-in member | Own journal, permitted research views, scoped analysis, alerts and bounded jobs. Own export or deletion request requires step-up. | Other people's records, credentials, global model controls and operational jobs |
| Administrator | Explicit membership administration, provider configuration and permitted operational controls with audit and fresh authentication | Automatic access to private user content, direct recorder or holdout access, arbitrary destinations or bypass of evidence rules |
| Local operator | Local workspace only, after local session establishment | Hosted identity, remote access and automatic cross-user migration |
| Scheduled worker | Only named job operations under a separate scoped workload identity. Recheck delegated authority when consuming a user job. | Interactive sessions, human-only settings, arbitrary export and privilege escalation |

**Identity design.** Retain the direct Google authorization-code flow with S256 PKCE. Use only `openid email profile`. Validate issuer, audience, signature, times, nonce, one-time state, verified email and exact `ALLOWED_EMAILS` membership. Persist the issuer and subject as the account key. Use a separate explicit admin grant, empty by default. Reject unrecognized identities and unavailable authorization state. Do not assume verified email establishes MFA.

Use revocable database-backed sessions with 30-minute idle and eight-hour absolute limits as initial maxima. Rotate on sign-in, elevation and renewal, invalidate prior handles, synchronize logout and close active streams on revocation. Offer session review, individual and global sign-out. Require fresh proof within five minutes for keys, exports, deletion, allow-list changes and global controls. Verify issuer authentication freshness or a separately trusted step-up signal. Deny sensitive actions when proof is unavailable. A renewed cookie alone is insufficient. Local mode needs a user-presence mechanism independent of the browser session.

**Service design.** Keep redirects in `proxy.ts`. Independently authenticate and authorize every handler, action, stream and backend operation. Strip client-supplied identity headers at ingress. Bind a short-lived signed internal request to its workload, audience, actor, session reference, request target, method, payload and replay-resistant identifier. Verify current server-side session and permissions again at the API. Keep credentials purpose-specific and rotate them. A service assertion cannot replace the human session. Use a separate explicit authorization contract for scheduled jobs. Public exceptions must be minimal, documented and tested.

## Abuse cases and decisions

Ratings describe potential impact before verification, not confirmed vulnerabilities. **Critical** blocks exposure involving broad secret access or unauthorized protected changes. **High** requires mitigation before the affected deployment. **Medium** requires a tracked owner and reviewed disposition. The application maintainer owns product fixes, the deployment operator owns external controls, and the release reviewer verifies both.

Category IDs refer to the [OWASP Top 10 for 2025](https://owasp.org/Top10/2025/). ASVS references use [OWASP ASVS 5.0.0](https://asvs.owasp.org/). The [per-requirement checklist](ASVS-CHECKLIST.md) supplies the complete mapping. The last column names the verification outcome expected from later steps.

| Code | OWASP category | Code | OWASP category |
|---|---|---|---|
| A01 | Broken Access Control | A06 | Insecure Design |
| A02 | Security Misconfiguration | A07 | Authentication Failures |
| A03 | Software Supply Chain Failures | A08 | Software or Data Integrity Failures |
| A04 | Cryptographic Failures | A09 | Security Logging and Alerting Failures |
| A05 | Injection | A10 | Mishandling of Exceptional Conditions |

| ID · priority | Scenario and consequence | Top 10 | ASVS focus | Required result |
|---|---|---|---|---|
| T01 · Critical | A member reads another journal or invokes an admin operation through a shared gateway identity. | A01, A06 | V4, V8, V13, V15 | Direct handler and backend tests deny foreign objects, ungranted operations and additional fields, even without proxy enforcement. |
| T02 · Critical | A stale or stolen session survives logout, or weak identity binding permits account takeover. | A07, A04 | V3, V6–V10 | Mocked OIDC rejects mismatched or replayed responses. Expired, replaced and revoked sessions fail everywhere, including streams and sensitive actions. |
| T03 · High | A hostile browser origin causes a settings change or job submission with ambient authority. | A01, A07 | V3.5, V4 | Every mutation rejects missing or invalid CSRF proof. Browser and workload paths are distinct. Demo writes always fail. |
| T04 · High | An untrusted archive, replay payload or snapshot causes an out-of-scope read, overwrite or resource exhaustion. | A05, A08, A10 | V1, V2, V5 | Synthetic wrong-format, oversized, linked, truncated and invalid-provenance fixtures fail before any persistent change. |
| T05 · High | Model, user or exchange content becomes active browser content, a query, command or privileged tool instruction. | A05, A06 | V1, V3, V15 | Render inert text, bind query values, reject unapproved fields, keep tools read-only and verify script and framing policy. |
| T06 · Critical | A configured provider, notification endpoint or redirect sends a secret to an unintended network destination. | A01, A02, A04 | V1.3.6, V12, V13, V15.3.2 | Deny destinations outside the purpose-specific list, validate DNS and connected peer, reject redirects by default and bound time and bytes. |
| T07 · High | Excessive jobs, sockets, user operations or subscriptions consume worker capacity, storage or provider budget. | A06, A10 | V2, V4, V15 | Apply identity and IP quotas, bounded queues, backpressure, cancellation, deadlines and cost limits. Preserve capacity for normal use. |
| T08 · Critical | Host, volume, transport or image exposure discloses service credentials, session material or provider keys. | A02, A04 | V11–V13 | Production refuses unsafe settings. Demonstrate least privilege, protected transport, independent key rotation and recovery with synthetic secrets. |
| T09 · Critical | A dependency, build job or repository change alters the shipped application or exfiltrates credentials. | A03, A08 | V13, V15 | Verify locked dependencies, provenance, SBOM, scoped CI access and repository protections. Separate untrusted builds from publication. |
| T10 · High | Security events lack attribution, or sensitive content enters logs and makes them unsafe to share. | A09, A05 | V14, V16 | Correlate denials and sensitive events by pseudonymous actor and request ID. Prove redaction, retention and alerting with synthetic markers. |
| T11 · High | Private information appears in a demo, browser cache, export, push payload or restored backup. | A01, A02, A04 | V3, V13, V14 | Verify public-field projection, tenant isolation, cache clearing and export scope. Test recovery and deletion boundaries without touching protected data. |
| T12 · High | A job or imported record is misattributed, replayed or partially applied, undermining evidence or learning integrity. | A06, A08 | V2, V5, V8 | Reject unauthorized transitions, duplicate effects and incomplete writes using isolated fixtures. Preserve all existing decision gates. |
| T13 · High | An unavailable identity service, corrupt snapshot, stale feed or failed dependency causes an unauthorized fallback or misleading success. | A10, A09 | V2, V16 | Fail closed on identity and scope, mark unavailable data honestly, avoid partial commits and expose only safe error references. |

## Current controls and open questions

| Reviewed source | Observed protection | Remaining verification or change |
|---|---|---|
| `apps/web/src/server/host-auth.ts`, `app/auth/[action]/route.ts`, `proxy.ts` | PKCE, nonce, state, RS256 verification, explicit email list, signed cookies with host prefix, Secure, HttpOnly and SameSite=Lax. Timed renewal exists. | The signed session carries email and time fields. Clearing a cookie does not revoke all copies. Add server-side session state, per-operation checks, step-up, throttling and audit. |
| Web `server/guard.ts`, `server/proxy.ts`, API `security.py`, `private_host.py` | Method and path lists, browser-origin checks and a shared token. Private middleware covers HTTP and sockets except minimal health. | A shared token cannot prove end-user rights. Review absent-origin paths and require scoped, signed requests. Local public market reads need migration. |
| API `config.py`, `middleware.py`, `ai/routes.py` | Wildcard CORS rejection, per-client rate limiting and streamed body limits exist. | Apply limits before web buffering and across workers. Some schemas, including verdict input, accept extra fields. Enumerate legitimate fields before tightening. |
| API `ai/crypto.py`, `ai/client.py`, `main.py` | Provider keys use AES-GCM, HKDF and provider-bound authenticated data. Private startup checks secret lengths and private URL settings. AI requests include address checks and redirect restrictions. | Local file fallback shares the data trust boundary. Verify entropy, key separation, connection-time checks and every external sender. Length alone cannot establish randomness. |
| `apps/web/next.config.ts`, `public/sw.js`, web `server/demo.ts` | Framing, content sniffing, referrer and permissions protections exist. Push navigation targets alerts. Demo reads verify a configured digest. | Verify complete headers on errors and redirects, nonce policy, service-worker scope, subscription ownership, logout cleanup and snapshot field review. No patch claim follows from the Next.js 16.4.6 pin. |
| Dockerfiles, Compose files, package manifests and `SECURITY.md` | Non-root web/API images, read-only roots, dropped capabilities and private API port removal are present. Lockfiles and conditional vulnerability-reporting instructions exist. | Verify effective network separation, egress, quotas, runtime mounts, release workflow, reporting contact and remote repository policies. No tracked GitHub workflow was identified in this review. |

## Work plan and release gates

Each approved step gets a separate local commit. Run the affected suites once per step, then the full CI-equivalent security suite once at the end. Use synthetic data and mocked dependencies. Record omissions and failed checks. Never present a static observation as a passing test.

| Step | Work and acceptance evidence |
|---|---|
| **0 — current stop** | Threat model and complete L2 tracking baseline. Check document structure and links only. Wait for **STEP 0 APPROVED**. |
| **1 — identity** | Verify current official Google and Next.js guidance and advisories. Pin a supported patched Next.js 16 release. Complete the direct OIDC design, branded accessible sign-in, server-side sessions, CSRF, independent route authorization, throttling and audit. Include mocked identity, session lifecycle, ownership and denied-action tests. |
| **2 — backend boundary** | Move browser API and socket access behind the web service. Require signed requests, narrow explicit public exceptions and strict Pydantic/Zod schemas. Bound request, response and job sizes, enforce timeout and queue policy, validate paths and destinations, constrain parsers and output, and verify authorization and resource limits with isolated fixtures. |
| **3 — unspecified** | No Step 3 was supplied. Place import-boundary validation under Step 2, CI fixtures under Step 4 and final reporting under Step 7. Do not infer permission for a new ingestion path, protected data access or evidence changes. |
| **4 — runtime and supply chain** | Harden images, networks, secret injection, rotation, egress, TLS and browser policies. Verify CSP nonces, compatibility with rendering and caches, Trusted Types feasibility, external asset integrity, worker scope and push privacy. Pin actions by SHA, minimize permissions, configure dependency updates, branch and secret protection. Prepare CI for typecheck, lint, unit, accessibility, mocked OIDC, route enumeration, import fixtures, headers, local ZAP baseline, Semgrep, CodeQL, gitleaks, Trivy, npm audit/signatures, OSV, pip-audit with locked hashes, CycloneDX and license review. Keep all test targets disposable and isolated. |
| **5 — privacy and operations** | Review privacy, terms and risk disclosures. Restrict cookies to essentials. Implement scoped export and deletion requests, log retention and redaction, audit alerts, health reporting, reporting contact, rotation and incident runbooks. Demonstrate a backup and restore drill in an isolated destination with synthetic records. No production overwrite or protected-store reads. |
| **6 — product finish** | Capture baseline before changing the UI. Audit visible copy and record removed strings. Use original assets and existing tokens. Complete loading, empty and error states, tour, keyboard help, command palette, settings, About, PWA and social metadata, branded error pages, screenshots, release and contribution documentation. Compare the same build profile, routes and device settings before and after. Targets are largest JS chunk below 250 KB, desktop Lighthouse at least 92, mobile at least 90 and cached API p95 below 300 ms. Record size basis, sample size, cache state and exceptions. |
| **7 — verification and stop** | Run the complete suite once. Create `docs/SECURITY-REPORT.md`, `docs/RESIDUAL-RISKS.md` and `docs/PRODUCTION-CHECKLIST.md`. Include severity, fix status, per-mode route/role matrix, all ASVS dispositions, scan counts, fixture results, performance and open operator dependencies. Wait for **PUSH APPROVED**. Then push main normally, never force, and verify a fresh clone against the published revision using safe fixtures. |

## Limits and residual risks

- **Operator evidence required.** Google client ownership, approved redirects, MFA and recovery policy, access gateway or VPN, DNS, certificates, backup custody, retention requirements, alert recipient and reporting contact require confirmed operator inputs. No remote change is authorized in Step 0. Review conflicts with provider capabilities before enabling sensitive operations.
- **Repository administration required.** Local commits cannot prove branch protection, secret scanning, push protection, Actions policy or hosted CI availability. Confirm permissions and service entitlements. Hosted results unavailable before an approved push must remain pending in the report.
- **Unknowns remain.** A malicious dependency or zero-day can evade scans. A compromised developer machine, host or identity account can act with trusted privileges. Phishing, stolen sessions and administrator mistakes remain possible. Provider outages and incorrect market data can affect availability and conclusions. Isolation, monitoring, independent recovery and scoped credentials limit impact.
- **Scope limits.** This review cannot certify legal compliance, guarantee profitability, prove an absence of vulnerabilities or validate production backup contents. No production restore, destructive cleanup, user invitations, external publication or direct access to protected stores is part of this step. Any later conflict with immutable records, evidence rules, deletion constraints or missing permissions must be reported before acting.
