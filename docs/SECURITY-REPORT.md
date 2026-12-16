# Security release review

**Hold release. No push or public deployment authorized.** Local remediation
started from `acec5ed` on main and includes follow-up work through `efc6c61`. This replaces the initial findings summary
while retaining the baseline counts for comparison. A successful local scan
does not establish safety on a different host, image or vulnerability feed.

## Follow-up verification on 17 December

The [five-control review](ASVS-CHECKLIST.md) links each decision to code,
fixtures and outstanding work. The [private installation](PRIVATE-TRANSPORT.md)
now needs a dedicated internal issuer and service identities in addition to
the existing ingress TLS certificate. The default local stack is still a
development configuration. Deployment of the new state and receipt namespaces
invalidates in-flight Google sign-in challenges. Restart any pending sign-in.
Existing session and account records are not migrated.

| Check | Follow-up result |
|---|---|
| Web and workspaces | Type checking and lint passed. All 555 tests passed in a single run with one worker and a 90-second test timeout, including anonymous route inventory. |
| API and synthetic imports | 527 passed and five optional provider cases skipped. The isolated Python process used the same Polars CPU detection override documented below. |
| Authorization | Checked order, separate state and grant digests, duplicate requests, principal and session binding, revocation, timeout and replay. The protected file and compressed-body cases fail before parsing. |
| Security tooling | Actionlint and scoped Ruff passed. Gitleaks reported no matches in the reviewed code change stream. Three synthetic passive review tests distinguish unsafe responses from expected controls. Semgrep 1.189.0 returned zero findings and zero scan errors across 360 scoped app, package and deployment paths. Protected data paths were excluded. |
| Private Compose | A fresh stack passed authenticated readiness through the TLS listener, anonymous access denial, wrong hostname rejection and plaintext refusal on API and gateway. A disallowed CONNECT destination returned 403 on an encrypted connection. The test used an isolated uplink and ephemeral certificates. It did not exercise live Google or provider access. |
| ZAP 2.17.1 | Final hook-compatible passive baseline exited 0. It covered 63 URLs. 67 rules passed, zero warnings, zero failures, zero ignored rules. All 27 reported instances in the three original categories passed the contextual checks below. |
| Local responses | All 16 GET and HEAD checks passed. The planner browser fixture verified that market and timeframe travel in the POST body, leave no query parameters and produce no form serialization before JavaScript. The browser intercepted the request before analysis. |
| TLS | The isolated NGINX test passed. Loopback tests with disposable keys and simulated upstreams accepted the ingress client, denied a missing client certificate, refused a wrong API hostname and plaintext API request, and rejected an unapproved destination over the encrypted proxy. The first generated leaf certificates lacked authority identifiers. The fixture issuer was corrected without relaxing trust checks. |

The workspace suites ran before the final planner-only UI correction.
Its production rebuild, 16 HTTP checks, targeted Playwright test and
passive baseline ran on the corrected version. Initial browser attempts
timed out at navigation and at the request wait. The final test waits for
a working client-side interaction in a new empty context before choosing
values. It intercepts the analysis request without calling the engine.
The private stack used the same transport code before the UI correction.
The combined application and deployment are still subject to hosted CI.

The following earlier results are retained for comparison. They do not
substitute for verification of the exact release revision.

## Findings and disposition

| Priority | Baseline | Remediation and verification |
|---|---|---|
| Critical | Web zlib1g | Replaced Debian runtime with digest-pinned Wolfi and the Node 24.24.0 binary from the pinned build stage. Rebuilt web had no high or critical Trivy matches. |
| High | 136 image occurrences | Replaced web, API, ingress and egress runtime packages. Removed the need to ship npm or pip build tooling in those application images. See image inventory below. |
| High | Four Python advisories | Removed orjson from the direct dependencies, lock and source imports. Used the existing strict decoder and a dedicated pydantic-core record encoder. OSV and hashed pip-audit returned no findings. |
| High | 12 suspected credentials in the diff stream | Ten distinct added-line fingerprints across two test files and their historical copies. The stream included removed lines. These were synthetic fixtures. Generated current markers and scoped .gitleaksignore to the exact historical commit, path, line and rule. No history rewrite or credential values in this report. |
| High | Deployment and repository protections | Open. Verify the live identity tenant, MFA, tunnel, secret scanning, push protection, main branch checks and private disclosure channel with the operator. No remote settings were changed. |
| Medium | Ingress and isolation headers | Replaced the former Caddy listener with non-root NGINX. Tested private TLS, HSTS, rejection of the wrong host and request size limits using disposable credentials. Forwarded identity headers are overwritten. Added isolation headers and fallback CSP. |
| Medium | Static analysis | Replaced two parser-incompatible type expressions with equivalent explicit types. Reviewed and narrowed Web Push findings as described below. |
| Medium | Research permissions | No expansion of private backend socket or six legacy research methods. Require an explicit product and authorization review before enabling any of them. |
| Medium | Operations and ASVS | Local backup drill and synthetic import checks do not establish restore coverage on the deployed host. See remaining gaps below. |
| Low | Prior test harness issues | The initial review corrected three anonymous clients, literal test queries and formatting. Authorization tests remain enabled. |

The four prior advisory records were [4403](https://osv.dev/vulnerability/PYSEC-2026-4403),
[4404](https://osv.dev/vulnerability/PYSEC-2026-4404),
[4405](https://osv.dev/vulnerability/PYSEC-2026-4405) and
[4406](https://osv.dev/vulnerability/PYSEC-2026-4406).
Synthetic tests cover canonical UTF-8 bytes, sorted and unsorted keys, exponents,
negative zero, NumPy values and invalid records. Local uv sync also removed the obsolete package. No historical observations were
opened to check compatibility. Strict decoding may reject malformed legacy
records. Do not rewrite or silently repair such inputs.

## Runtime inventory

The following inventory is from the preceding remediation baseline through `c579c1a`.
It does not attest later TLS-enabled release images. Trivy 0.77.0 scanned exported images with the local review database, offline
language checks and the HIGH and CRITICAL severity filter. The counts are
occurrences. Lower severities were outside this check. The pinned Valkey image
uses its prior scan. No new scan was run for the optional cache. Recheck the final build against a refreshed feed.

| Image | Prior critical / high | Current critical / high | Syft CycloneDX components |
|---|---:|---:|---:|
| Web | 1 / 49 | 0 / 0 | 250 |
| API | 0 / 65 | 0 / 0 | 2,036 |
| Egress | 0 / 5 | 0 / 0 | 1,758 |
| Ingress | 0 / 17 | 0 / 0 | 147 |
| Valkey | 0 / 0 | 0 / 0 | Not rebuilt |
| Total | 1 / 136 | 0 / 0 | |

Components include packaged files. Syft 1.57.2 produced four inventories.
The npm and Python check on web and API returned zero unresolved entries.
The old web image's npm, qrcode-terminal and spdx-exceptions entries dropped
out. Reviewed aiosignal 1.4.0 Apache 2.0 and numba 0.68.1 BSD-2-Clause
metadata against distribution licences. The setuptools vendor copy of
[autocommand 2.2.2](https://pypi.org/project/autocommand/2.2.2/) contains
LICENSE and declares LGPLv3. The mapping applies only to that version and
label. Unknown labels and an unreviewed version still failed targeted checks.
Keep licence texts and review source and notice obligations before redistribution.
This check does not cover every OS package or replace distribution review.

## Verification record

Local Windows runner, Node 24, Python 3.13 and Linux Docker Desktop. Used
temporary test stores, synthetic identities, isolated source staging and
a separate Compose project with disconnected uplink. Only the loopback web
listener was published. No live provider, recorder or production datastore
was used as a test target. Builds used normal packaging interfaces. Engine
rules, evidence gates, the closed registry and holdout state were unchanged.

| Check | Result |
|---|---|
| Installation and lint | Locked uv sync, npm ci with scripts off, type checking, workspace lint, targeted Ruff and Actionlint passed. |
| JavaScript | Four non-web suites passed 329 tests. Web had one failed suite in the combined run. The isolated route inventory passed with a 90-second timeout. No assertions were removed. |
| Python and import fixtures | Initial collection stopped with a runtime error. With Polars CPU autodetection bypassed for the test process, 524 passed, five optional tests skipped and the mocked Ollama test failed. That test passed alone. All ten record tests passed. Require an uninterrupted run on a supported CI host. |
| Dependencies | npm audit zero, signature audit successful, OSV lock checks clean. Hash-enforced pip-audit under Python 3.13 reported 59 packages and no findings. A different interpreter failed during package preparation. |
| Gitleaks | Version 8.30.1, 430 commits in the filtered source and documentation history through 9fc7e91. Zero remaining matches after exact fixture exclusions. Protected paths, raw datasets and unselected file types were outside scope. |
| Semgrep | Version 1.189.0, 358 source files. Two original parser errors resolved. Three remaining NGINX findings in that pass were addressed by validating local hosts, using a canonical private authority and disabling upstream HTTP upgrades. The four-file deployment rerun returned zero findings or errors. |
| CodeQL | Open. Both hosted analyses and full remote policy checks require the approved revision in CI. |
| Container boundary | Seven checks passed including unsigned request rejection, authorized web forwarding, body limits, runtime restrictions, internal-only API and read-only secret mount. The loopback health response was 200. |
| Browser and identity | Private production build, mocked OIDC, headers, sign-in accessibility, authenticated read and logout passed. The isolated browser used longer timeouts and reduced GPU usage. |
| Accessibility | 14 of 14 page loads and 14 axe checks passed across desktop and mobile widths with Edge and a network-restricted local fixture. |
| OWASP ZAP, previous build | Baseline 2.17.1, 64 URLs, 65 rules passed, zero failed and three warnings. That earlier run exited 2. See the follow-up above. |

### Passive scanner follow-up

The original scan grouped notices by plug-in ID. The follow-up uses the
ZAP pre-shutdown hook and checks the exact alert reference and response
in memory. ZAP switches from the default automation framework to its
hook-compatible baseline runner. Counts and default reporting of informational
alerts differ between runners. The workflow preserves the scanner exit code
with pipefail. The hook does not skip rules or change severity.

| Notice | Follow-up and controls |
|---|---|
| [10038-3](https://www.zaproxy.org/docs/alerts/10038-3/) | ZAP saw the separate report-only Trusted Types policy. The 12 reviewed responses also carried enforcing CSP. Missing CSP (10038-1) fails review. Do not remove the enforcing policy or count Trusted Types as enforced. |
| [10049-1](https://www.zaproxy.org/docs/alerts/10049-1/) | ZAP identified non-storable content. All 11 matched responses had no-store. The checker requires private no-store and rejects public or immutable caching. |
| [10031](https://www.zaproxy.org/docs/alerts/10031/) | The former planner form exposed field names to URL serialization. The planner now has labeled controls with no native submission. Trading selects a market by exact registry lookup. The review compares all rendered attributes except nonces to the same route without a query. All four observed matches were already present in the query-free attributes. The comparison handles uppercase static symbols and lowercase market IDs. |
| [10202](https://www.zaproxy.org/docs/alerts/10202/) | An intermediate native POST form generated a CSRF notice. The final planner has no form action. It uses the existing origin-checked JSON endpoint. No dummy token or scanner rule exclusion was added. |

Three synthetic review tests cover a missing enforcing header, cacheable
content and changed attributes. Informational classification is limited to
the observed local responses. It does not establish browser safety for all
routes, origins or user data. The review prints counts only.

The two call-specific Semgrep exceptions are P-256 generation required by
[Web Push encryption](https://www.rfc-editor.org/rfc/rfc8291.html#section-3.1)
and [VAPID](https://www.rfc-editor.org/rfc/rfc8292.html#section-2). They do
not disable the rule on other calls. Revisit them on protocol changes.
The ten historical scanner exceptions remain visible for independent review.

## Import and isolation

All 12 synthetic cases in the Binance import suite passed. These exercise
path and market scope, timestamp units on both sides of the cutover, missing
intervals without filling, scientific funding notation, timing tolerance,
ordering, checksums, resume, read-only archive listing, parser incompatibility
and receipt-only audits. They do not authorize a live import or reuse of a
holdout. Five optional live provider tests were skipped.

The isolated local stack used an alternate loopback port and a disconnected
uplink. The real Google client, provider accounts, live payment or trading
systems and production records were not used. The existing Docker Desktop
installation was started for verification. Other Compose projects were not
used as targets. The local configuration uses a separate listener. Private
configuration replaces it with the TLS listener and requires Docker Compose
support for the override tag. Private TLS was exercised with an ephemeral certificate and an
isolated client. No live tunnel or production certificate was used.

## Authorization and ASVS

The [route matrix](ROUTE-MATRIX.md) lists the web handlers, middleware-only
routes, page access, 101 HTTP method/path entries and one backend WebSocket.
The table combines source enumeration and role-policy checks. Anonymous
inventories and selected role tests passed. A complete live cross-product
of every parameter, method, identity and deployment was not exercised.

The [ASVS 5.0.0 checklist](ASVS-CHECKLIST.md) maps 253 Level 1 and Level 2
requirements. Application-scoped review counts are 14 verified, 108 partial,
zero rows classified Gap, 58 awaiting review, 20 requiring external evidence and 53 proposed
exclusions. This is not Level 2 certification. The [OWASP project](https://owasp.org/www-project-application-security-verification-standard/)
defines the standard. Provider controls, proxy and tenant configuration,
recovery across stores, log handling, field-level isolation and unresolved
scanner findings still require review.

## Performance and release decision

The [Step 6 measurements](PERFORMANCE.md) recorded 204,414 bytes for the
largest raw browser chunk, Lighthouse 100 desktop and 98 mobile, warm demo
quote p95 of 8.42 ms and synthetic cached candle p95 of 24.58 ms. The cache
test passed in the prior review. Earlier paint regressions, test variability,
real devices and service latency behind the new ingress remain relevant.
These figures predate the local ingress change.

Release remains blocked by verification of the exact revision in hosted CI,
including both CodeQL languages, and by production-specific controls.
The three earlier passive categories were reviewed on an isolated build.
No production site was scanned.
The five prior gaps now have application controls or documented decisions.
V5.1.1 is verified for the web upload surface. The four other rows remain
partial. Verify every applicable workflow, service identity and deployed
destination policy. Keep private streaming disabled. The offline importer
and evidence policy are outside the upload decision.

Use the [residual risks](RESIDUAL-RISKS.md) and [production checklist](PRODUCTION-CHECKLIST.md)
before release. A push requires separate explicit authorization. The remote
commit and fresh-clone verification remain pending.
