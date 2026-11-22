---
inclusion: always
---

# Testing rule for this project

Do not re-run tests that already passed unless something they cover has changed.

- The ledger in `PROGRESS.md` (section "Verification ledger") lists every suite, its command, the paths it covers
  and the commit where it last passed.
- Before running a suite, check `git diff --name-only <last verified commit> -- <paths>`. Empty output means the result
  still stands: do not run it again, and do not "double check".
- Run only new or changed tests while developing. Run each affected suite once at the end of a phase, then update its
  ledger row in the same commit.
- Docker images and the browser suites are the exception only when their inputs changed (Dockerfiles, `apps`, `packages`).
- Never loop test, fix, test on suites that are green. Fix the failing test, run that test, move on.