# Final security review

**Release blocked. No push authorized.** This review started from local main
at c8fe227. It includes the verification fixes described below. There is no
hosted CI attestation for the resulting commit. No live tenant or public
deployment was exercised. The application remains a paper research workspace.

## Scope and methods

The local verification followed the repository security workflow on Windows,
Node 24, Python 3.13 and Docker Desktop Linux containers. It used an isolated
source staging directory, synthetic identities, temporary stores and a separate
Compose project. Only supported application interfaces were used for research
inputs. No production datastore was mounted in the test stack. The application
policy, model behavior, evidence thresholds, closed registry and holdout state
were outside the change set.

The container builds used a reduced source context. The API context omitted
two optional pinned research JSON assets. Web images were built while shared
test fixtures were being corrected. The direct API tests used the repository
Python package and temporary fixture stores. The final private Next build used
the corrected page sources. Image measurements apply to those specific builds.
Rebuild and verify release images from the approved revision in CI.

## Findings and disposition

These priorities describe local release risk. Scanner severity counts are
reported separately. An unresolved match does not establish an exploit or
credential disclosure.

| Priority | Finding | Disposition |
|---|---|---|
| Critical | Trivy reported one critical zlib1g finding in the web image and high findings across four images. | Open. Update affected packages or base images and verify rebuilt images. Review exposure and mitigations for every remaining finding. |
| High | 12 possible secret matches in the scoped history stream. Repeated diffs and synthetic fixtures can produce multiple matches. | Open. Triage privately before publication, revoke confirmed credentials, review access and coordinate any history remediation with the owner. Never force-push. |
| High | Both dependency scanners flagged four advisories on locked orjson 3.13.0. | Open. Neither result supplied a fixed version. Keep untrusted data away from remaining parser paths. Require a tested remediation without invalidating research provenance. |
| High | Production identity, tunnel enforcement and repository protections have no live verification here. | Open. Confirm MFA, allowed identities, ingress, secret scanning, branch rules, push protection and the reporting channel. |
| Medium | Internal-only Docker networks dropped the local web port binding while reporting a healthy web container. | Fixed. A dedicated loopback Caddy ingress connects to the isolated web tier. Local and private merged port inventories were checked separately. |
| Medium | The private policy denies the live backend socket and six legacy research methods, including shadow promotion. | Deny-by-default preserved. Confirm required functionality before expanding any permission. |
| Medium | Security logging and recovery do not cover every host, provider or historical copy. | Open. Confirm review and retention ownership, alert delivery and a representative recovery exercise. |
| Medium | Three negative API tests implicitly signed their own anonymous requests. | Fixed the test clients to sign only explicitly credentialed calls in those tests. Anonymous refusal and authorized operations passed. |
| Low | A synthetic test built three count queries by concatenating fixed table names. Import order and line length failed lint. | Replaced the queries with literals and applied formatting only. No SQL changes to application logic. |

The four package records are [PYSEC-2026-4403](https://osv.dev/vulnerability/PYSEC-2026-4403),
[4404](https://osv.dev/vulnerability/PYSEC-2026-4404),
[4405](https://osv.dev/vulnerability/PYSEC-2026-4405) and
[4406](https://osv.dev/vulnerability/PYSEC-2026-4406). The two scans refer
to the same four records. The [runtime review](RUNTIME-SECURITY.md) documents
the remaining uses of the library.

## Verification results

| Check | Result and scope |
|---|---|
| Reproducible installs | npm ci with install scripts disabled and locked uv sync completed. |
| Type checking and builds | Workspace typecheck, private production Next build, both Compose image builds and Caddy configuration adaptation passed. |
| Lint | Design colour validation and actionlint passed. Three stale page copies were replaced with the committed versions and passed targeted ESLint. Two unused-variable warnings remain in phase12.ts. The five Python lint findings were corrected and affected files passed Ruff. |
| JavaScript and TypeScript | 553 unique passing cases. First run had 545 passes and five replay failures without revision metadata. Providing the actual IA_CODE_COMMIT made all five pass. Two omitted test files contributed three additional passing tests, including route inventory. |
| Python and import fixtures | 515 passed after targeted corrections, five optional live-provider tests skipped. Initially 512 passed and three failed. During the focused rerun Polars could not identify SSE3. Only that rerun used a process-specific CPU detection override on the same x64 host. |
| Authorization | Anonymous dynamic web handler inventory, API anonymous inventory, worker permissions, signing, session rotation, expiry, revocation, step-up, privacy scopes and hostile origin tests passed. See [authorization matrix](ROUTE-MATRIX.md). |
| Dependency checks | npm audit reported zero findings. Signature checks verified 393 packages and 100 attestations. Hash-enforced pip-audit and OSV reported the same four Python advisories. |
| History scanning | Gitleaks 8.30.1 returned 12 matches with full redaction. The input was a filtered source and documentation diff stream. Protected paths, raw datasets and other file types were excluded. This does not constitute full-history clearance. |
| CodeQL | Unverified. The hosted Python and JavaScript/TypeScript analysis jobs were not run. No local CodeQL CLI was available. |
| Container boundary | Seven fixture checks passed including unsigned access denial, web forwarding, oversized body rejection, API and web runtime restrictions, internal API isolation and read-only secret mount. The initial checks used a temporary loopback relay. The corrected Compose ingress then returned HTTP 200 through its own host binding. |
| Passive ZAP | 2.17.1, 64 URLs, 64 rules passed, zero failed and four new warnings. Exit 2. Isolated loopback listener in the ingress network namespace. |
| CycloneDX | Syft 1.57.2 reported 3,501 components in web and 3,032 in API, including packaged files. The licence policy returned six names requiring review. |

### Open scanner findings

ZAP flagged [user-controlled HTML attributes](https://www.zaproxy.org/docs/alerts/10031/),
[missing CSP](https://www.zaproxy.org/docs/alerts/10038/),
[cacheability](https://www.zaproxy.org/docs/alerts/10049/) and
[site isolation](https://www.zaproxy.org/docs/alerts/90004/).
These are warning categories. A possible injection warning does not establish
script execution. Check affected response classes in isolation, including
redirects, fallback pages and static resources. The passing sign-in header
check does not establish header coverage on every path. Keep these medium
priority until triaged. The Semgrep warnings and scan errors also remain
unresolved. No sensitive output, example payloads or raw scanner logs are
included.

The six unresolved licence entries are aiosignal, autocommand, npm, numba,
qrcode-terminal and spdx-exceptions. Review the exact installed versions,
licence texts, attribution and distribution terms before release. A missing
or unrecognized licence label alone does not establish a violation.

### Image severity counts

Trivy 0.77.0 scanned exported images using a freshly downloaded vulnerability
database. Counts are package findings in the high and critical severity filter,
with repeated IDs across packages or images possible. Scanner exit success
here means a JSON report was produced. The workflow's high/critical policy
would **fail**. The local runner used offline image analysis after fetching
the database. Additional language databases or hosted checks may differ.

| Image | Critical | High | Unique IDs within image | Findings with suggested fix |
|---|---:|---:|---:|---:|
| Web | 1 | 49 | 35 | 40 |
| API | 0 | 65 | 23 | 16 |
| Python 3.13 Alpine | 0 | 5 | 5 | 5 |
| Valkey 8 Alpine | 0 | 0 | 0 | 0 |
| Caddy 2 Alpine | 0 | 17 | 11 | 16 |
| Total occurrences | 1 | 136 | — | 77 |

Stop public release. Review the web image first. Assign package updates to
the maintainer and verify fixes against the exact image digests. Keep incident
handling and review of possible secret matches separate from image remediation.
Do not count missing suggested versions as safe.
| Browser verification | Mock Google sign-in, nonce and security headers, sign-in accessibility, authorized read, stale verification, cross-origin rejection, verified profile export and logout passed. The first browser attempts timed out during resource contention. Recovery used a longer browser timeout and reduced GPU usage in the isolated runner. |
| Accessibility | Zero axe findings on 14 page/viewport combinations. Dashboard, Trading, Markets, Collection, AI settings, Alerts and Backtests were exercised at 1440×900 and 390×844. Automated rules cover only part of accessibility. The installed Playwright browser revision differed from the required one, so the isolated harness used Edge. |
| Static analysis | Semgrep scanned 399 paths and returned two warnings and two scan errors. Treat as incomplete. Only counts were retained. No suppression or waiver was applied. |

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
support for the override tag. Private TLS was checked at the configuration
level and in the mocked HTTPS fixture, without a deployed tunnel or certificate.

## Authorization and ASVS

The [route matrix](ROUTE-MATRIX.md) lists the web handlers, middleware-only
routes, page access, 101 HTTP method/path entries and one backend WebSocket.
The table combines source enumeration and role-policy checks. Anonymous
inventories and selected role tests passed. A complete live cross-product
of every parameter, method, identity and deployment was not exercised.

The [ASVS 5.0.0 checklist](ASVS-CHECKLIST.md) maps 253 Level 1 and Level 2
requirements. Application-scoped review counts are 13 verified, 98 partial,
11 gaps, 58 awaiting review, 20 requiring external evidence and 53 proposed
exclusions. This is not Level 2 certification. The [OWASP project](https://owasp.org/www-project-application-security-verification-standard/)
defines the standard. Provider controls, proxy and tenant configuration,
recovery across stores, log handling, field-level isolation and unresolved
scanner findings still require review.

## Performance and release decision

The [Step 6 measurements](PERFORMANCE.md) recorded 204,414 bytes for the
largest raw browser chunk, Lighthouse 100 desktop and 98 mobile, warm demo
quote p95 of 8.42 ms and synthetic cached candle p95 of 24.58 ms. The cache
test also passed in this review. Earlier paint regressions, test variability,
real devices and service latency behind the new ingress remain relevant.
These figures predate the local ingress change.

Use the [residual risks](RESIDUAL-RISKS.md) and [production checklist](PRODUCTION-CHECKLIST.md)
before release. A push requires separate explicit authorization. The remote
commit and fresh-clone verification remain pending.
