# Contributing to InsightAxis

Start with the [local setup](README.md) and [deployment modes](docs/DEPLOYMENT.md).
Use Node 24, the repository lockfiles and the API Python environment. Work on a
small branch and describe the user problem, scope and verification in your PR.

## Before review

- Use synthetic fixtures and a temporary data directory. Keep live accounts,
  provider credentials, personal journals and research stores out of tests,
  screenshots, logs and commits.
- Keep analysis and measurement rules separate from presentation changes.
  Never edit protected research records, the closed registry or holdout state.
  Access historical results only through approved application interfaces.
- Use the shared design tokens. Check a narrow phone viewport, keyboard
  navigation, focus, reduced motion and the unavailable-data state.
- Run the affected tests once. Document failed checks and their fixes. For a
  release, reserve the full security run for final verification.
- Include before and after measurements for performance work. Document the
  browser, dataset, build mode and any unmeasured cases.
- Keep the API and recorder private. Report vulnerabilities through
  [the security policy](SECURITY.md).

Keep dependency changes explicit, include relevant lockfiles and retain notices
for third-party code. Contributions use the repository's [MIT license](LICENSE).
