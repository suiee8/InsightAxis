# InsightAxis workspace update

**Unreleased · application version 0.1.0**

Start with **Take a tour** on the dashboard. Press **?** for shortcuts or
**/** to open market search. The search window also links to Markets, Planner
and Settings. Settings brings together chart time, alerts, optional providers
and privacy controls. The read-only demo shows a limited set of options.

A mobile device can add the workspace to its home screen using the browser's
installation controls where supported. A network connection is still required.
The optional alert service worker remains scoped to alerts. Private pages and
account data are outside the offline cache.

## Operator notes

- Rebuild for the intended deployment mode. Keep the private host behind its
  access gateway. See [runtime security](RUNTIME-SECURITY.md) and
  [operations](OPERATIONS.md) for provisioning and recovery.
- The presentation update needs no database migration. No analysis rules,
  eligibility criteria, research data or order capabilities changed.
- The production build uses experimental Next.js chunking controls. Recheck
  the [performance budgets](PERFORMANCE.md) after framework or chart upgrades.
- Release awaits final security verification and owner authorization. Refer to
  [SECURITY.md](../SECURITY.md) for private reporting.
