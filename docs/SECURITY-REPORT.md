# Security release review

**Hold release. No push or public deployment authorized.** Local remediation
started from `acec5ed` on main and includes code through `c579c1a`. This replaces the initial findings summary
while retaining the baseline counts for comparison. A successful local scan
does not establish safety on a different host, image or vulnerability feed.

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

Trivy 0.77.0 scanned exported images with the local review database, offline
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
| OWASP ZAP | Baseline 2.17.1, 64 URLs, 65 rules passed, zero failed and three warnings. Exit 2 still blocks a clean workflow. |

### Passive scanner follow-up

Site isolation warning 90004 disappeared. Remaining categories were
[10031](https://www.zaproxy.org/docs/alerts/10031/) on planner and trading,
[10038](https://www.zaproxy.org/docs/alerts/10038/) on root, robots.txt,
sitemap.xml and trading, and [10049](https://www.zaproxy.org/docs/alerts/10049/)
on a WebP asset, metadata paths and trading. No demonstrated injection or
private content in shared cache was established.

The new CI response test passed all 16 GET and HEAD probes. Ordinary HTML
and fallback responses carried nonce CSP, isolation policy and no-store.
A benign unknown market marker did not appear in rendered HTML tags.
Both missing metadata routes returned 404 with headers. Direct checks from
the ingress network namespace also found CSP and no-store. These observations
do not identify every response variant seen by ZAP or prove browser-side
safety. Review the exact response status, content type, attribute context and
cache directives under a controlled capture on the release build. Keep the
baseline enabled. Do not store tokens, cookies, bodies or raw reports.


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
requirements. Application-scoped review counts are 13 verified, 104 partial,
5 gaps, 58 awaiting review, 20 requiring external evidence and 53 proposed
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

Release remains blocked by the passive baseline warnings, verification of the
full CI revision including both CodeQL languages, and production controls.
The five remaining ASVS gaps concern principal binding, import budgets,
internal transport and network destination enforcement. Keep private streaming
disabled. Do not change evidence gates to close an import finding.

Use the [residual risks](RESIDUAL-RISKS.md) and [production checklist](PRODUCTION-CHECKLIST.md)
before release. A push requires separate explicit authorization. The remote
commit and fresh-clone verification remain pending.
