# Production checklist

**Decision — blocked.** Checked items identify evidence collected in the local
review. Unchecked items need separate evidence before release. This checklist
does not authorize a push, deployment or public link.

## Source and verification

- [x] Record reviewed revision and role inventory in the [security report](SECURITY-REPORT.md).
- [x] Review [route permissions](ROUTE-MATRIX.md), [privacy and recovery](OPERATIONS.md)
  and [performance budgets](PERFORMANCE.md).
- [x] Exercise synthetic archive import fixtures and isolated operational restore.
- [ ] Clear or explicitly mitigate all release-blocking findings. Require
  independent review of each accepted exception, expiry date and owner.
- [x] Triage the reported history matches. The 10 exact historical locations
  are synthetic fixtures. The scoped follow-up scan returned zero matches.
- [x] Check rebuilt application images, scoped dependency audits and the
  npm/Python image licence inventory. See the report for versions and limits.
- [ ] Independently confirm history exceptions. If a credential was ever real,
  revoke it at the issuer, review usage and document containment. Never include
  candidate values in an issue or commit.
- [x] Exercise step order, ownership and one-time grant use in synthetic tests.
- [x] Define the [web file policy](FILE-HANDLING.md) and reject attachments.
- [x] Exercise the private Compose stack with disposable service identities,
  negative TLS tests and a disconnected outbound network.
- [ ] Verify deployed [private service identities](PRIVATE-TRANSPORT.md), transport,
  network-level destination restrictions and operator-only import limits.
  Review session concurrency, remediation deadlines and key custody with
  named operators. Private backend streaming stays disabled.
- [x] Review the three passive notice categories and run the hook-compatible
  ZAP baseline against the rebuilt local listener. Zero failures or warnings.
- [ ] Verify clean CI on the exact release revision. Include both CodeQL languages,
  Semgrep, history scanning, dependency and image checks, licence decisions,
  SBOMs, browser authorization, accessibility and passive baseline results.
- [ ] Confirm ASVS applicability and collect missing evidence per deployment.
  Record any exceptions against the [ASVS checklist](ASVS-CHECKLIST.md).
- [ ] Confirm protected main, restricted workflow permissions, dependency updates,
  secret scanning, push protection and a working private reporting channel.

## Deployment

- [ ] Choose one mode per origin and build. Keep local on loopback. Publish only
  a reviewed, hash-pinned snapshot without secrets or write capabilities for demo.
- [ ] Restrict private web ingress to the approved VPN or identity gateway.
  Confirm direct API, recorder, cache and internal service access are blocked.
  Verify TLS, host allow-list, HSTS, CSP, proxy forwarding and outbound rules
  on the deployed network. Run containers unprivileged with resource limits.
- [ ] Provision independent secrets from protected storage. Verify operator and
  member identities, callback registration, minimal scopes and provider MFA.
  Test negative login, revocation, account removal, stale verification and
  step-up with the actual provider. No credentials in screenshots or logs.
- [ ] Confirm application and build modes agree. Verify /health and /health?live=1,
  monitoring delivery, disk capacity, worker progress and quote freshness.
- [ ] Confirm retention policy, incident owner and recovery targets. Restore
  approved backups offline, reconcile recent deletions and revoked keys, and
  test rollback to a known-good release. Keep identity and backup keys separate.
- [ ] Validate desktop and physical phone behavior behind the actual gateway.
  Verify performance under representative traffic and review all accessibility
  findings. Confirm the risk notice, paper-only behavior and operator contact.

## Change control

- [ ] Obtain the explicit words **PUSH APPROVED** before any push.
- [ ] Confirm the working tree, intended remote, source revision and branch.
  Push main normally, with no force. Stop if the remote has diverged.
- [ ] Verify the remote revision in a fresh isolated clone. Compare the commit,
  lockfiles and expected files. Use synthetic fixtures and inspect the remote
  CI result. Record any remaining differences before deployment.
- [ ] Make a separate release decision after all blocking items are addressed.
  Preserve the closed research registry, evidence criteria and HOLDOUT_USED.
