# Residual risks

Reviewed for the Step 7 release decision. These risks persist even if a later
build passes every automated check. The [security report](SECURITY-REPORT.md)
lists the known blockers separately. The owner decides whether to accept
remaining exposure after the blocking items are resolved.

| Risk and potential impact | Controls and remaining work | Responsible party |
|---|---|---|
| Unknown vulnerabilities in the browser, OS, framework or parsers may expose private data. | Keep the backend isolated, restrict ingress and egress, monitor advisories and rebuild promptly. Scanners cannot prove absence of defects. | Maintainer and host operator |
| A compromised host can read active sessions, keys in memory and decrypted data. A VPN cannot prevent this. | Use separate administrator identities, disk protection, endpoint monitoring and offline recovery. Rebuild on trusted equipment and rotate all affected credentials. | Host operator |
| A compromised developer machine or CI identity can inject code before review. | Protect main, require independent review, restrict workflow permissions and verify a fresh checkout. Confirm protections in the actual repository. | Repository administrator |
| A compromised dependency or build image can execute with application privileges despite valid provenance. | Review transitive dependencies, scanner and image versions, hashes, SBOMs and licences. Replace mutable image tags with reviewed digests. Rebuild after disclosure. | Maintainer |
| Phishing, session theft or weak Google account recovery can grant legitimate-looking access. | Restrict email eligibility, require strong provider MFA and gateway policy, use fresh verification and revoke sessions. Verify recovery with the tenant administrator. | Identity administrator |
| Provider, market feed, tunnel, DNS or internet outages can delay charts, alerts or login. | Check freshness and readiness separately. Treat missing data as unavailable. Pause reliance on alerts until operators validate recovery. | Operator and user |
| A shared browser, retained audit records, exported JSON or old backups may expose personal information. | Use separate profiles, protect downloads and review retention. Apply approved removal requests before restoring service. The operational snapshot excludes several stores. | Operator and user |
| A malicious file, exchange response or model output can be misleading or consume resources. | Preserve schema and size limits, render untrusted content safely, isolate providers, review alerts and monitor resource usage. Never give generated text authority over trading or deployment. | Maintainer |
| A burst of requests, disk exhaustion or process restarts may defeat in-memory quotas or disrupt workers. | Enforce limits at the gateway, monitor storage and tasks, test recovery and validate scaling assumptions. Process-local limits need separate review across replicas. | Operator |
| Local mode trusts software on the same machine. A live machine or browser compromise can bypass those assumptions. | Keep it loopback-only on a trusted single-user host. Never publish it as a demo or private service. | Local operator |

## Review cadence

Review these risks before any release, after a material incident or change of
provider, and at least monthly during operation. Track the owner, due date,
verification result and any accepted exception privately. Keep sensitive
incident records outside Git. Use the [incident and recovery runbook](OPERATIONS.md).

## Remediation follow-up

The isolated service network uses signed HTTP. A compromised container or
host with network visibility may still observe plaintext. The application
gateway and Docker network boundary do not demonstrate independent outbound
firewall enforcement. Keep the stack on one trusted host and verify network
policy before hosting. Do not enable private browser streaming as a workaround.

Five ASVS gaps and deployment-specific reviews remain. Legacy malformed
records may fail stricter decoding. A local scan using an existing database
may miss new disclosures. APK packages are resolved at build time, so the
base digest alone does not reproduce a runtime image. Retain release image
digests and matching SBOMs. Rebuild and scan the exact revision in CI.
