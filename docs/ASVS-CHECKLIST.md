# InsightAxis ASVS Level 2 review

Phase 28 remediation, updated 2026-12-17 against Step 0 · 2026-12-16 · Source baseline `77528a0`

This is a review queue, not a certification. The [threat model](THREAT-MODEL.md) defines T01–T13, the baseline observations and the release decisions. Step numbers below identify the primary implementation owner in that plan. The current table records review status. Unverified rows remain open.

## Remediation review

The [runtime policy](RUNTIME-SECURITY.md) defines session concurrency, key
custody, rotation and remediation targets. Private browser streaming stays
disabled. Revisit ticket requirements before changing permissions.

| Control | Application evidence | Remaining verification |
|---|---|---|
| V2.3.1 | Login and step-up state and receipts have separate digest namespaces. Synthetic tests exercise swapped identities, another session of the same owner, skipped steps, repeated use, expiry and revocation. | Review every multi-step business workflow and the live identity provider independently. |
| V5.1.1 | [File handling](FILE-HANDLING.md) documents zero upload extensions and zero stored or expanded bytes, JSON budgets and handling of suspicious material. Boundary tests reject multipart, ZIP, CSV, binary and compressed JSON. | Reopen if any upload feature is added. This status is limited to the web upload surface. |
| V12.3.1 | [Private deployment](PRIVATE-TRANSPORT.md) requires service certificates, a TLS gateway and HTTPS for the API. | Check production issuer, external providers, VPN, monitoring and management paths. |
| V12.3.3 | Private ingress verifies the web identity. The relay checks an ingress client certificate. The web server rejects private network HTTP before signing. | Verify the final deployment and certificate rotation. Local development is a separate plaintext mode. |
| V13.2.5 | The private application requires the exact HTTPS proxy, the internal service origin and the CONNECT host and port allow-list. Network configuration separates the application from the uplink. | Confirm host egress enforcement and authorized destinations with the operator. |

These changes address the five missing implementation or documentation
items. A partial row is still open. Counts do not imply full compliance.

## Scope and method

Use [OWASP ASVS 5.0.0](https://asvs.owasp.org/) and its [versioned English requirements CSV](https://github.com/OWASP/ASVS/releases/download/v5.0.0_release/OWASP_Application_Security_Verification_Standard_5.0.0_en.csv). The 253 rows include all 70 Level 1 requirements and 183 additional Level 2 requirements. Interpret each ID with that version, for example `v5.0.0-1.1.1` for V1.1.1. The short prompts below are InsightAxis-specific reminders. Use the full official requirement, including conditions, for acceptance. Level 3 is outside the requested target.

| Status | Count | Interpretation |
|---|---:|---|
| Partial | 108 | A relevant control or design exists in at least one path. End-to-end coverage remains unverified. |
| Gap | 0 | The target needs an implementation or documented decision missing from the reviewed paths. |
| Review | 58 | Insufficient information for an implementation judgment. Inspect and verify before release. |
| External | 20 | Requires operator, infrastructure or identity-provider evidence. Delegation does not prove compliance. |
| N/A* | 53 | Proposed exclusion for the stated architecture. Confirm the reason against every deployment before accepting it. |
| Verified | 14 | Checked in the application and local fixtures for the stated scope. No production assurance is implied. |

Assess local, public demo and private-host separately. A control present only in private-host cannot close the local or demo checks. Google owns password entry and factor recovery. InsightAxis is an OIDC client, does not offer user passwords, and does not accept Google access tokens as API authorization. Reopen exclusions if these roles change. Check dependencies and auxiliary tools before accepting technology exclusions.

## Step 7 evidence and limits

The original baseline had 88 partial controls, 34 gaps and zero verified rows.
The following IDs were checked against the local application and synthetic
fixtures. All other rows retain their baseline status unless explicitly marked
partial after implementation. Unreviewed conditions and proposed exclusions
do not count as passes. Review the complete requirements before making any
external assurance claim.

| Application checks | Evidence |
|---|---|
| V7.2.3, V7.2.4, V7.3.1, V7.3.2, V7.4.1, V7.4.3 | sessions.py and test_sessions.py cover random handles, rotation, idle and absolute expiry, server invalidation and all-session revocation. |
| V9.1.1, V9.1.2, V9.1.3 | host-auth.ts restricts identity assertions to RS256 and the configured Google key endpoint. host-auth.test.ts and test_boundary.py exercise identity and service proof validation. |
| V10.2.1, V10.4.11, V10.5.1, V10.5.4 | host-auth.ts and its tests, the one-time challenge store and callback cover code flow binding, scope, nonce and client checks. Provider-side settings remain external. |

The partial upgrades cover authentication throttling and verification, profile
removal, per-service permissions, audit events, backup controls, strict inputs
and dependency inventory. See [route policy](ROUTE-MATRIX.md) and the
[final report](SECURITY-REPORT.md). They do not establish complete ownership
checks for every field, tamper-proof logging or tenant enforcement.

## Review evidence to collect

| Threats | Source anchors inspected in Step 0 | Evidence needed before closure |
|---|---|---|
| T01–T03 | `apps/web/src/proxy.ts`, `server/host-auth.ts`, `server/guard.ts`, `app/auth/[action]/route.ts`, API `security.py` and `private_host.py` | Per-mode authorization matrix, negative role and owner tests, mocked OIDC, expiry, revocation and CSRF results |
| T04–T07 | API `middleware.py`, `routes.py`, `ai/client.py`, `ai/routes.py`, web `server/proxy.ts`, `next.config.ts` | Synthetic import fixtures, schema tests, safe rendering, egress and workload limits, socket lifecycle |
| T08–T09 | API `ai/crypto.py`, `main.py`, Dockerfiles, Compose manifests, package manifests | Key rotation drill, transport and image checks, SBOM, dependency and repository control attestations |
| T10–T13 | API `middleware.py`, web `server/demo.ts`, `public/sw.js`, `instrumentation.ts`, `docs/DEPLOYMENT.md` | Redaction samples, audit and retention review, snapshot isolation, recovery drill and failure tests |

Web paths above are relative to `apps/web/src` unless otherwise stated. API paths are relative to `apps/api/src/insightaxis_api`. The test files `apps/api/tests/test_security.py` and `apps/web/src/server/host-auth.test.ts` are starting points only. No suites ran in this step.

For each row record the mode, revision, reviewer, date, control location, test or external attestation, redacted result and open finding ID. Record exceptions with rationale, owner, compensating control and review date. Close a row only after all applicable modes have evidence. Report failures and unknowns separately from accepted exclusions. A risk acceptance never counts as a pass.

Requirement numbering and level assignments are adapted from the OWASP ASVS project, © OWASP Foundation and contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). This adapted checklist is offered under the same license. The prompts, threat references and preliminary statuses are project-specific.

## V1 — Encoding and sanitization

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V1.1.1 | 2 | Review | Decode once before validation | T05 | 2 |
| V1.1.2 | 2 | Partial | Encode at final render | T05 | 2 |
| V1.2.1 | 1 | Partial | Match escaping to HTML and response context | T05 | 2 |
| V1.2.2 | 1 | Partial | Encode URL components independently | T05 | 2 |
| V1.2.3 | 1 | Review | Keep data out of executable scripts | T05 | 2 |
| V1.2.4 | 1 | Review | Check bound SQL values and fixed identifiers | T05 | 2 |
| V1.2.5 | 1 | Review | Exclude request-driven command execution | T05 | 2 |
| V1.2.6 | 2 | N/A* | No LDAP interface | T05 | 2 |
| V1.2.7 | 2 | N/A* | No XPath query service | T05 | 2 |
| V1.2.8 | 2 | N/A* | No TeX processor | T05 | 2 |
| V1.2.9 | 2 | Review | Treat pattern input as literals and bound runtime | T05 | 2 |
| V1.3.1 | 1 | Review | Confirm plain text at every rich-content sink | T05 | 2 |
| V1.3.2 | 1 | Review | Exclude dynamic evaluation of model and user output | T05 | 2 |
| V1.3.3 | 2 | Review | Bound values before sensitive sinks | T05 | 2 |
| V1.3.4 | 2 | Review | Reject active SVG from imports | T05 | 2 |
| V1.3.5 | 2 | Review | Disallow supplied expressions and templates | T05 | 2 |
| V1.3.6 | 2 | Partial | Check every outbound destination at connection time (T06) | T05 | 2 |
| V1.3.7 | 2 | Review | Keep templates fixed | T05 | 2 |
| V1.3.8 | 2 | N/A* | No JNDI runtime | T05 | 2 |
| V1.3.9 | 2 | N/A* | No Memcached integration | T05 | 2 |
| V1.3.10 | 2 | Review | Keep formatting directives application-owned | T05 | 2 |
| V1.3.11 | 2 | N/A* | No outbound mail composition | T05 | 2 |
| V1.4.1 | 2 | Review | Review native parser and numerical library boundaries | T07 | 2 |
| V1.4.2 | 2 | Review | Limit sizes before numeric conversion and allocation | T07 | 2 |
| V1.4.3 | 2 | Review | Release handles, streams and jobs on cancellation | T07 | 2 |
| V1.5.1 | 1 | Review | Exclude unsafe XML features from all parsers | T04 | 2 |
| V1.5.2 | 2 | Partial | Restrict decoding to explicit data schemas | T04 | 2 |

## V2 — Validation and business logic

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V2.1.1 | 1 | Partial | Inventory accepted fields, ranges and encodings | T04 | 2 |
| V2.1.2 | 2 | Partial | Record contextual checks per operation | T04 | 2 |
| V2.1.3 | 2 | Partial | Document limits for imports and jobs | T04 | 2 |
| V2.2.1 | 1 | Partial | Enforce types and business constraints | T04 | 2 |
| V2.2.2 | 1 | Partial | Repeat validation server-side | T04 | 2 |
| V2.2.3 | 2 | Partial | Validate related values and mutually exclusive fields | T04 | 2 |
| V2.3.1 | 1 | Partial | Bind multi-step workflows to one authorized principal | T12 | 2 |
| V2.3.2 | 2 | Partial | Enforce workload and workflow bounds | T12 | 2 |
| V2.3.3 | 2 | Partial | Confirm atomic changes and recovery from partial writes | T12 | 2 |
| V2.3.4 | 2 | Partial | Check concurrent claims and quota reservation | T12 | 2 |
| V2.4.1 | 2 | Partial | Bound expensive calls by identity and cost | T07 | 2 |

## V3 — Browser security

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V3.2.1 | 1 | Review | Constrain direct navigation to API and file responses | T05 | 4 |
| V3.2.2 | 1 | Partial | Render plain text with safe content types | T05 | 4 |
| V3.3.1 | 1 | Partial | Verify Secure and host scope | T02 | 1 |
| V3.3.2 | 2 | Partial | Check SameSite for login and session flows | T02 | 1 |
| V3.3.3 | 2 | Partial | Check host prefix, root path and absent Domain | T02 | 1 |
| V3.3.4 | 2 | Partial | Require HttpOnly on sensitive cookies | T02 | 1 |
| V3.4.1 | 1 | Partial | Cover all HTTPS responses with HSTS | T05 | 4 |
| V3.4.2 | 1 | Partial | Confirm exact CORS origins in every mode | T05 | 4 |
| V3.4.3 | 2 | Partial | Verify restrictive script policy with fresh nonces | T05 | 4 |
| V3.4.4 | 2 | Partial | Confirm nosniff across error and success paths | T05 | 4 |
| V3.4.5 | 2 | Partial | Protect callback and sensitive referrers | T05 | 4 |
| V3.4.6 | 2 | Partial | Deny framing across pages | T05 | 4 |
| V3.5.1 | 1 | Partial | Verify CSRF defenses on every unsafe request | T03 | 1 |
| V3.5.2 | 1 | N/A* | Design uses independent CSRF checks, no reliance on preflight | T03 | 1 |
| V3.5.3 | 1 | Partial | Confirm sensitive changes require unsafe methods | T03 | 1 |
| V3.5.4 | 2 | Review | Isolate demo and private origins | T03 | 1 |
| V3.5.5 | 2 | Review | Review worker and window message origins and schemas | T03 | 1 |
| V3.7.1 | 2 | Review | Verify maintained browser technologies | T05 | 4 |
| V3.7.2 | 2 | Partial | Allow only intended redirect destinations | T05 | 4 |

## V4 — HTTP APIs and sockets

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V4.1.1 | 1 | Partial | Check media types on all responses | T01 | 2 |
| V4.1.2 | 2 | Review | Restrict HTTP to HTTPS redirects to browser pages | T01 | 2 |
| V4.1.3 | 2 | Review | Trust forwarded values only from the configured edge | T01 | 2 |
| V4.2.1 | 2 | Review | Check consistent request framing and parsing through all hops | T01 | 2 |
| V4.3.1 | 2 | N/A* | No GraphQL operations | T07 | 2 |
| V4.3.2 | 2 | N/A* | No GraphQL introspection endpoint | T07 | 2 |
| V4.4.1 | 1 | Partial | Require encrypted external sockets | T07 | 2 |
| V4.4.2 | 2 | Review | Check explicit origins at upgrade | T07 | 2 |
| V4.4.3 | 2 | Partial | Bind streams to authenticated sessions or scoped tickets | T07 | 2 |
| V4.4.4 | 2 | Partial | Link stream issuance to an authenticated HTTPS session | T07 | 2 |

## V5 — File handling

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V5.1.1 | 2 | Verified | Specify per-format import policy and resource budgets | T04 | 2 |
| V5.2.1 | 1 | Partial | Enforce streamed and decoded byte limits | T04 | 2 |
| V5.2.2 | 1 | Review | Verify format by content and schema | T04 | 2 |
| V5.2.3 | 2 | Review | Cap archive expansion, entries and nesting | T04 | 2 |
| V5.3.1 | 1 | Review | Keep untrusted files out of executable and public paths | T04 | 2 |
| V5.3.2 | 1 | Review | Verify generated names and confined storage | T04 | 2 |
| V5.4.1 | 2 | Review | Reject untrusted file paths including links and aliases | T04 | 2 |
| V5.4.2 | 2 | Review | Generate safe download names and headers | T04 | 2 |
| V5.4.3 | 2 | Review | Determine quarantine and malware scanning requirements | T04 | 2 |

## V6 — Authentication

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V6.1.1 | 1 | Partial | Document login throttling and abuse recovery | T02 | 1 |
| V6.1.2 | 2 | N/A* | No local password vocabulary | T02 | 1 |
| V6.1.3 | 2 | Partial | Separate federated, local and workload identities | T02 | 1 |
| V6.2.1 | 1 | N/A* | Password length delegated | T02 | 1 |
| V6.2.2 | 1 | N/A* | Password change delegated | T02 | 1 |
| V6.2.3 | 1 | N/A* | Current password check delegated | T02 | 1 |
| V6.2.4 | 1 | N/A* | Common password checks delegated | T02 | 1 |
| V6.2.5 | 1 | N/A* | Password composition delegated | T02 | 1 |
| V6.2.6 | 1 | N/A* | No application password field | T02 | 1 |
| V6.2.7 | 1 | N/A* | No local password entry or paste control | T02 | 1 |
| V6.2.8 | 1 | N/A* | No local password comparison | T02 | 1 |
| V6.2.9 | 2 | N/A* | Maximum password length delegated | T02 | 1 |
| V6.2.10 | 2 | N/A* | Password validity delegated | T02 | 1 |
| V6.2.11 | 2 | N/A* | Contextual password filters delegated | T02 | 1 |
| V6.2.12 | 2 | N/A* | Breached password screening delegated | T02 | 1 |
| V6.3.1 | 1 | Partial | Rate-limit login attempts and callback failures | T02 | 1 |
| V6.3.2 | 1 | Review | Verify no default accounts or fallback logins | T02 | 1 |
| V6.3.3 | 2 | External | Establish multifactor assurance with the identity operator | T02 | 1 |
| V6.3.4 | 2 | Review | Check equivalent assurance across enabled sign-in paths | T02 | 1 |
| V6.4.1 | 1 | N/A* | No local activation passwords | T02 | 1 |
| V6.4.2 | 1 | N/A* | No knowledge-based recovery | T02 | 1 |
| V6.4.3 | 2 | N/A* | Password resets delegated | T02 | 1 |
| V6.4.4 | 2 | External | Review identity provider factor recovery | T02 | 1 |
| V6.5.1 | 2 | N/A* | No application OTP reuse window | T02 | 1 |
| V6.5.2 | 2 | N/A* | No lookup secret storage | T02 | 1 |
| V6.5.3 | 2 | N/A* | No local OTP generator | T02 | 1 |
| V6.5.4 | 2 | N/A* | No application-issued MFA codes | T02 | 1 |
| V6.5.5 | 2 | N/A* | No local out-of-band code lifetime | T02 | 1 |
| V6.6.1 | 2 | N/A* | No telephone authentication | T02 | 1 |
| V6.6.2 | 2 | N/A* | No local out-of-band challenges | T02 | 1 |
| V6.6.3 | 2 | N/A* | No application verification codes | T02 | 1 |
| V6.8.1 | 2 | N/A* | Single configured issuer | T02 | 1 |
| V6.8.2 | 2 | Partial | Verify signature against trusted issuer keys | T02 | 1 |
| V6.8.3 | 2 | N/A* | No SAML consumer | T02 | 1 |
| V6.8.4 | 2 | Partial | Require verified assurance and freshness for step-up | T02 | 1 |

## V7 — Session management

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V7.1.1 | 2 | Partial | Document idle and absolute bounds | T02 | 1 |
| V7.1.2 | 2 | Partial | Set parallel-session policy | T02 | 1 |
| V7.1.3 | 2 | Partial | Document issuer and local session responsibilities | T02 | 1 |
| V7.2.1 | 1 | Partial | Validate session on server at every decision point | T02 | 1 |
| V7.2.2 | 1 | Partial | Verify dynamic session handles independent of service keys | T02 | 1 |
| V7.2.3 | 1 | Verified | Use random opaque session handles | T02 | 1 |
| V7.2.4 | 1 | Verified | Issue fresh identifiers on authentication and elevation | T02 | 1 |
| V7.3.1 | 2 | Verified | Enforce inactivity expiry at the store | T02 | 1 |
| V7.3.2 | 2 | Verified | Preserve hard expiry across rotations | T02 | 1 |
| V7.4.1 | 1 | Verified | Invalidate old tokens server-side at logout | T02 | 1 |
| V7.4.2 | 1 | Partial | Revoke all sessions on disable or removal | T02 | 1 |
| V7.4.3 | 2 | Verified | Provide termination of other sessions | T02 | 1 |
| V7.4.4 | 2 | Review | Check logout visibility on protected screens | T02 | 1 |
| V7.4.5 | 2 | Partial | Permit authorized per-user session revocation | T02 | 1 |
| V7.5.1 | 2 | Partial | Require recent authentication before sensitive changes | T02 | 1 |
| V7.5.2 | 2 | Partial | Provide authenticated session review and revocation | T02 | 1 |
| V7.6.1 | 2 | Partial | Define federation logout and fresh-auth behavior | T02 | 1 |
| V7.6.2 | 2 | Partial | Require explicit sign-in intent | T02 | 1 |

## V8 — Authorization

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V8.1.1 | 1 | Partial | Define function and object rules for all actors | T01 | 1 |
| V8.1.2 | 2 | Partial | Specify field visibility and writable fields per role | T01 | 1 |
| V8.2.1 | 1 | Partial | Verify permissions per operation | T01 | 1 |
| V8.2.2 | 1 | Partial | Enforce object ownership on reads and changes | T01 | 1 |
| V8.2.3 | 2 | Partial | Enforce field permissions on input and output | T01 | 1 |
| V8.3.1 | 1 | Partial | Require independent authorization inside each service | T01 | 1 |
| V8.4.1 | 2 | Review | Verify user isolation and document any shared workspace | T01 | 1 |

## V9 — Self-contained tokens

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V9.1.1 | 1 | Verified | Reject invalid signatures and MACs | T02 | 1 |
| V9.1.2 | 1 | Verified | Constrain verification algorithms | T02 | 1 |
| V9.1.3 | 1 | Verified | Use preconfigured trusted key sources | T02 | 1 |
| V9.2.1 | 1 | Partial | Verify validity windows and bounded skew | T02 | 1 |
| V9.2.2 | 2 | Partial | Enforce purpose and token type | T02 | 1 |
| V9.2.3 | 2 | Partial | Bind tokens to intended recipients | T02 | 1 |
| V9.2.4 | 2 | Review | Confirm audience isolation across services and environments | T02 | 1 |

## V10 — OAuth and OpenID Connect

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V10.1.1 | 2 | Partial | Limit token recipients and storage | T02 | 1 |
| V10.1.2 | 2 | Partial | Accept only responses to a client-initiated flow | T02 | 1 |
| V10.2.1 | 2 | Verified | Bind code flow with state, nonce and PKCE | T02 | 1 |
| V10.2.2 | 2 | N/A* | Single authorization server | T02 | 1 |
| V10.3.1 | 2 | N/A* | No OAuth bearer API audience | T02 | 1 |
| V10.3.2 | 2 | N/A* | No OAuth resource-server grants | T02 | 1 |
| V10.3.3 | 2 | N/A* | No access-token user lookup | T02 | 1 |
| V10.3.4 | 2 | N/A* | No bearer-based assurance decision | T02 | 1 |
| V10.4.1 | 1 | External | Verify registered callback allow-list | T02 | 1 |
| V10.4.2 | 1 | External | Review provider code delivery | T02 | 1 |
| V10.4.3 | 1 | External | Review code lifetime and single use | T02 | 1 |
| V10.4.4 | 1 | External | Restrict enabled grants | T02 | 1 |
| V10.4.5 | 1 | N/A* | No public-client refresh flow | T02 | 1 |
| V10.4.6 | 2 | External | Confirm provider PKCE enforcement | T02 | 1 |
| V10.4.7 | 2 | N/A* | No dynamic client registration | T02 | 1 |
| V10.4.8 | 2 | N/A* | No offline refresh token requested | T02 | 1 |
| V10.4.9 | 2 | N/A* | No retained access or refresh grants | T02 | 1 |
| V10.4.10 | 2 | Partial | Verify confidential client authentication on exchange | T02 | 1 |
| V10.4.11 | 2 | Verified | Confirm minimum provider scopes | T02 | 1 |
| V10.5.1 | 2 | Verified | Bind ID tokens to one login attempt | T02 | 1 |
| V10.5.2 | 2 | Partial | Persist issuer and subject as stable identity | T02 | 1 |
| V10.5.3 | 2 | Partial | Pin issuer and provider metadata sources | T02 | 1 |
| V10.5.4 | 2 | Verified | Validate client audience and authorized party | T02 | 1 |
| V10.5.5 | 2 | N/A* | No OIDC back-channel logout receiver | T02 | 1 |
| V10.6.1 | 2 | External | Identity operator controls provider token types | T02 | 1 |
| V10.6.2 | 2 | External | Review identity operator logout controls | T02 | 1 |
| V10.7.1 | 2 | External | Verify provider consent behavior | T02 | 1 |
| V10.7.2 | 2 | External | Confirm consent screen content | T02 | 1 |
| V10.7.3 | 2 | External | Verify grant review and revocation at provider | T02 | 1 |

## V11 — Cryptography

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V11.1.1 | 2 | Partial | Define key lifecycle, custody and emergency rotation | T08 | 4 |
| V11.1.2 | 2 | Partial | Maintain an inventory of keys, algorithms and owners | T08 | 4 |
| V11.2.1 | 2 | Partial | Review cryptographic library use | T08 | 4 |
| V11.2.2 | 2 | Review | Verify versioned migration and algorithm replacement | T08 | 4 |
| V11.2.3 | 2 | Review | Check effective strength and entropy for every key | T08 | 4 |
| V11.3.1 | 1 | Review | Verify cipher modes and padding across integrations | T08 | 4 |
| V11.3.2 | 1 | Partial | Verify approved authenticated encryption | T08 | 4 |
| V11.3.3 | 2 | Partial | Check tamper rejection and binding to provider identity | T08 | 4 |
| V11.4.1 | 1 | Partial | Check all security hash choices | T08 | 4 |
| V11.4.2 | 2 | N/A* | No stored user passwords | T08 | 4 |
| V11.4.3 | 2 | Partial | Check signature and MAC digests | T08 | 4 |
| V11.4.4 | 2 | Partial | Verify key derivation and input entropy | T08 | 4 |
| V11.5.1 | 2 | Partial | Check randomness of tokens, challenges and nonces | T08 | 4 |
| V11.6.1 | 2 | Review | Review public-key algorithms, parameters and key uses | T08 | 4 |

## V12 — Secure communication

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V12.1.1 | 1 | External | Verify supported TLS protocol versions at edge | T08 | 4 |
| V12.1.2 | 2 | External | Verify negotiated cipher suites | T08 | 4 |
| V12.1.3 | 2 | Review | Determine whether client certificates require trust checks | T08 | 4 |
| V12.2.1 | 1 | External | Enforce HTTPS across external routes | T08 | 4 |
| V12.2.2 | 1 | External | Verify public certificate chain and renewal | T08 | 4 |
| V12.3.1 | 2 | Partial | Protect backend and remote service transport | T08 | 4 |
| V12.3.2 | 2 | Review | Check certificate validation in each outbound client | T08 | 4 |
| V12.3.3 | 2 | Partial | Require authenticated encryption for internal HTTP without downgrade | T08 | 4 |
| V12.3.4 | 2 | External | Verify internal certificate authorities where deployed | T08 | 4 |

## V13 — Configuration

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V13.1.1 | 2 | Partial | Complete the service, destination and protocol inventory | T06 | 4 |
| V13.2.1 | 2 | Partial | Authenticate service and storage traffic outside browser sessions | T06, T01 | 4 |
| V13.2.2 | 2 | Partial | Separate identities and privileges by workload | T06, T01 | 4 |
| V13.2.3 | 2 | Partial | Verify non-default credentials for each service | T06, T01 | 4 |
| V13.2.4 | 2 | Partial | Limit outbound resources by purpose | T06, T01 | 4 |
| V13.2.5 | 2 | Partial | Enforce network and application destination policies | T06, T01 | 4 |
| V13.3.1 | 2 | Partial | Verify controlled provisioning, storage and rotation | T08 | 4 |
| V13.3.2 | 2 | Partial | Restrict secret access per process and deployment | T08 | 4 |
| V13.4.1 | 1 | Review | Inspect production artifacts for metadata and backups | T11 | 4 |
| V13.4.2 | 2 | Review | Confirm production debugging is disabled | T11 | 4 |
| V13.4.3 | 2 | Review | Verify directory indexes are disabled | T11 | 4 |
| V13.4.4 | 2 | Review | Verify TRACE is disabled at edge and origin | T11 | 4 |
| V13.4.5 | 2 | Review | Restrict internal documentation and operational endpoints | T11 | 4 |

## V14 — Data protection

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V14.1.1 | 2 | Partial | Complete personal and sensitive data inventory | T11 | 5 |
| V14.1.2 | 2 | Partial | Set handling rules by class and lifetime | T11 | 5 |
| V14.2.1 | 1 | Review | Keep secrets out of URLs and referrers, review callback exception | T11 | 5 |
| V14.2.2 | 2 | Partial | Check shared caches and framework data caches | T11 | 5 |
| V14.2.3 | 2 | Review | Inventory outbound disclosures including notifications | T11 | 5 |
| V14.2.4 | 2 | Partial | Cover retention, removal and encrypted recovery across copies | T11 | 5 |
| V14.3.1 | 1 | Review | Clear sensitive state on logout and user change | T11 | 5 |
| V14.3.2 | 2 | Partial | Check no-store across protected pages and APIs | T11 | 5 |
| V14.3.3 | 2 | Review | Inventory browser stores, caches and service workers | T11 | 5 |

## V15 — Architecture and defensive coding

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V15.1.1 | 1 | Partial | Set remediation deadlines for dependency risks | T09 | 4 |
| V15.1.2 | 2 | Partial | Build versioned SBOM with transitive components | T09 | 4 |
| V15.1.3 | 2 | Partial | Identify costly operations and quotas | T09 | 4 |
| V15.2.1 | 1 | Review | Assess deployed dependencies against patch deadlines | T09 | 4 |
| V15.2.2 | 2 | Partial | Bound availability impact from costly features (T07) | T09 | 4 |
| V15.2.3 | 2 | Review | Confirm production images contain only required components | T09 | 4 |
| V15.3.1 | 1 | Review | Limit returned fields with response schemas | T01 | 2 |
| V15.3.2 | 2 | Partial | Check redirect suppression on outbound calls (T06) | T01 | 2 |
| V15.3.3 | 2 | Partial | Reject additional writable fields and unauthorized assignments | T01 | 2 |
| V15.3.4 | 2 | Review | Verify trusted client IP propagation | T01 | 2 |
| V15.3.5 | 2 | Partial | Check types, coercion and numeric boundaries | T01 | 2 |
| V15.3.6 | 2 | Review | Verify safe object construction and merging | T01 | 2 |
| V15.3.7 | 2 | Review | Enforce unambiguous handling of repeated parameters | T01 | 2 |

## V16 — Logging and error handling

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V16.1.1 | 2 | Partial | Inventory events, fields, destinations and retention | T10 | 5 |
| V16.2.1 | 2 | Partial | Include actor, decision, time and correlation data | T10 | 5 |
| V16.2.2 | 2 | External | Verify clock synchronization and timestamps | T10 | 5 |
| V16.2.3 | 2 | Review | Confirm approved log destinations only | T10 | 5 |
| V16.2.4 | 2 | Partial | Check structured formats and trace correlation | T10 | 5 |
| V16.2.5 | 2 | Partial | Verify redaction policy on every log path | T10 | 5 |
| V16.3.1 | 2 | Partial | Audit sign-in, sign-out and authentication failures | T10 | 5 |
| V16.3.2 | 2 | Partial | Audit authorization denials | T10 | 5 |
| V16.3.3 | 2 | Partial | Record security-sensitive changes and responses | T10 | 5 |
| V16.3.4 | 2 | Partial | Cover unexpected failures and control errors | T10 | 5 |
| V16.4.1 | 2 | Partial | Test log encoding and hostile text handling | T10 | 5 |
| V16.4.2 | 2 | External | Verify restricted, tamper-resistant log storage | T10 | 5 |
| V16.4.3 | 2 | External | Verify protected forwarding and alert delivery | T10 | 5 |
| V16.5.1 | 2 | Partial | Return safe generic errors with incident references | T13 | 5 |
| V16.5.2 | 2 | Partial | Check behavior during dependency outages | T13 | 5 |
| V16.5.3 | 2 | Partial | Verify denial and atomic recovery on exceptions | T13 | 5 |

## V17 — WebRTC

| Requirement | L | Status | Check or scope reason | Threat | Step |
|---|---|---|---|---|---|
| V17.1.1 | 2 | N/A* | No TURN relay | T07 | 2 |
| V17.2.1 | 2 | N/A* | No WebRTC media keys | T07 | 2 |
| V17.2.2 | 2 | N/A* | No DTLS media negotiation | T07 | 2 |
| V17.2.3 | 2 | N/A* | No SRTP media channel | T07 | 2 |
| V17.2.4 | 2 | N/A* | No media server | T07 | 2 |
| V17.3.1 | 2 | N/A* | No WebRTC signaling service | T07 | 2 |
| V17.3.2 | 2 | N/A* | No media signaling parser | T07 | 2 |
