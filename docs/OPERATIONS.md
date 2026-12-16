# Operating InsightAxis

The private host operator owns access, backups, retention and incident decisions.
Keep the web server behind the VPN or identity-aware tunnel. Expose neither
the backend nor the recorder. Use a separate browser profile per person.

## Data requests

Use Privacy > Manage my data. Private users verify their identity with Google
within five minutes of a sensitive action. Demo has no writable workspace.
Local mode trusts the loopback operator and has no Google account to remove.

| Action | Scope and limits |
| --- | --- |
| Download JSON | Known local browser entries and current tab risk settings. A private user gets their own profile and security summary. Owners also get annotations, alert definitions, subscription count and selected provider metadata. Free text can contain sensitive material. Protect downloads. |
| Clear saved browser data | Deletes selected app keys on this device after typed confirmation. Close other tabs first. Manage push separately in Alerts. Sign-out can also clear site storage in supporting browsers. |
| Clear notes and alerts | Owner only. Clears collection notes, tags, alert rules and server push registrations across devices after confirmation. Stop concurrent edits. A failure can leave partial results. Review and retry. |
| Delete my profile | Revokes that identity's sessions and removes its registration. Current audit pseudonyms are unlinked. A hashed binding remains to resist address reassignment. Earlier audit identifiers made with retired keys may persist. Remove access from ALLOWED_EMAILS separately to block re-registration. |

Provider keys are removed separately in AI settings. Saved analyses, alert
history, shared paper records, protected research, previous downloads, backups
and provider-held data are outside these controls. For additional requests,
verify identity privately, document the scope, use supported interfaces only
and record exclusions. Never edit the research archives to process a request.
No direct SQL purge. Obtain explicit approval for removal of any durable data.

## Monitoring and retention

- Check web GET /health?live=1 for process liveness. GET /health tests a signed
  API round trip, configured background task liveness and private session schema
  access. Demo needs no API. A 503 means keep traffic out and investigate.
  A 200 does not certify data freshness, upstream availability or worker progress.
- API JSON logs allow fixed events, request method, duration and status.
  Arbitrary messages, request paths, exception text and headers are omitted.
  The private audit database records time, pseudonymous actor when known,
  event and outcome. An authorization grant does not prove completion.
  Workspace privacy events record completion separately. A security-threshold
  warning marks each ten denied or missing events in a fixed five-minute UTC
  window. Route warnings and repeated readiness failures to the operator.
  No external paging service is configured by the app.
- Compose rotates local container logs at 10 MB with three files per container.
  Restrict host access. Configure equivalent rotation outside Compose. Check
  tunnel, proxy and platform logs separately. Disable query strings, bodies,
  credentials and cookies there. Follow [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
- Review monthly. Suggested targets are 90 days for security audit records and
  30 days for encrypted daily snapshots, subject to incident holds and operator
  policy. These are manual targets. No automatic audit or backup purge runs.
  Record approved disposal and use the Recycle Bin for approved file removal.
  Recycling does not guarantee secure erasure. Never recycle a live database.

## Operational backup and restore

This procedure covers ai.sqlite and ledger.sqlite only. It includes encrypted
provider records and private workspace content. It excludes session and identity
databases, secrets, browser data, market caches, quant studies, evidence,
recorder, registry and holdout files. It cannot reconstruct a complete host.
Never supply a protected store as an input. Follow the separate approved recovery
process for protected data. Keep the matching provider master key in separate
escrow. Loss of either encryption key may prevent recovery.

1. Use the API Python environment on a trusted offline host. Quiesce the web
   server, API and all writers. Use a restricted, encrypted disk and a private
   staging directory. Do not use links, shared temporary directories or live
   volumes. Both source databases must be closed, each at most 256 MiB, with
   no SQLite sidecars. If sidecars remain, stop and request database maintenance.
   Never discard them. Allow several times the combined database size in RAM.
2. Inject IA_BACKUP_KEY from a secret manager as 32 independently random bytes
   encoded in hex. Never pass it on the command line. Keep it separate from
   the archive and all service keys. Use a unique output name in an existing
   private directory outside the repository. Run from the repository root.

       python apps/api/src/insightaxis_api/backup.py snapshot /private/offline /vault/day-01.ia
       python apps/api/src/insightaxis_api/backup.py restore /vault/day-01.ia /private/new-restore

3. Snapshot uses the SQLite backup interface, checks integrity and encrypts
   both images together with AES-GCM. Restore authenticates before creating a
   new directory and runs SQLite integrity checks on both outputs. Never use
   partial output. Quarantine it on failure. Record time, revision, key version,
   archive identifier and outcome separately. Check the latest approved
   inventory to avoid restoring an old but authentic snapshot.
4. Keep restored plaintext isolated. Review intervening deletion requests,
   retired provider keys, subscriptions and access changes before reconnecting.
   Restore only to a compatible release. Validate through supported interfaces
   with outbound traffic blocked. Preserve current trusted identity bindings.
   If those are lost, deny all access until identities have been independently
   verified, including the owner. Never recover old sessions. Reissue provider
   credentials where needed. Keep the prior volume intact until acceptance.
5. Reopen only after an authorized operator verifies readiness, login,
   permissions and representative workspace reads. Record recovery time and
   missing changes since the snapshot. If checks fail, keep traffic closed
   and revert to the known-good volume and matching credentials when safe.

### Restore drill

On 2026-12-16 the isolated Windows test created two synthetic SQLite databases,
encrypted a snapshot, restored both into a fresh directory and verified both
marker rows and integrity checks. A wrong key and a truncated archive failed
before destination creation. Existing archive and restore paths were preserved.
No production files were involved. This verifies the storage procedure only.
Repeat quarterly and before migrations. From apps/api with its environment active run

    python -m pytest -q tests/test_privacy.py::test_restore_drill

## Incident response

1. Assign an incident lead. Record UTC times, revision, affected services and
   impact. Limit access to responders. Preserve redacted records and apply a
   retention hold. Never paste sensitive values into tickets or chat.
2. Close tunnel access, isolate affected hosts, stop suspect workers and
   disable affected integrations. Use a clean device for recovery. For
   suspected account theft revoke sessions everywhere and restrict allow-lists.
3. Determine which accounts, exports, keys and backups may be affected.
   Review audit events and access changes. Escalate suspected host compromise
   to a clean rebuild. Do not trust the compromised machine for rotation.
4. Rotate affected credentials below. Restore only verified snapshots.
   Test denial of old access, owner and member separation and readiness before
   gradually restoring service. Monitor denials and errors after reopening.
5. Document impact, containment and recovery. Have the operator assess
   notification obligations promptly with appropriate advice. Notify affected
   parties privately where required. Assign owners and dates for follow-up.

## Rotation checklist

- [ ] Inventory dependants and key versions. Isolate traffic and preserve a
  verified recovery path. Use independent random replacements.
- [ ] Revoke sessions and outstanding access before replacing AUTH_SECRET and
  IA_API_TOKEN on both tiers. Restart dependent workers. Rotation alone
  does not revoke sessions. Follow [runtime instructions](RUNTIME-SECURITY.md).
- [ ] Replace Google credentials at the provider and web tier. Review redirect
  origins, allowed accounts and owner identity. Revoke obsolete credentials.
- [ ] Replace provider keys and re-enter them under the new IA_MASTER_SECRET
  while isolated. Verify every provider before reopening. Never retire a
  master key while approved backups still require it.
- [ ] Renew affected tunnel, TLS and push keys. Re-register affected subscriptions.
- [ ] Snapshot with a new backup key, restore in isolation and update escrow.
  Treat copied archives as exposed if their previous key was compromised.
- [ ] Confirm old credentials fail. Record who verified the change and when.
