# Tables T1 — recovery and branch safety: closure evidence

PR #102 (`feat/table-session-t1-recovery`), final review approved. Reviewed head `1246f2bbdb4e2d1b4ee19137b303f5b44fdc6ccc`; merged with an exact-head guard (`gh pr merge --merge --match-head-commit …`) as merge commit `22d74783e9762c15ff070170f47b48d06efb11a3` on `main` (parents `0668827`, `1246f2b`; tree identical to the reviewed head). Not deployed.

Copied here because the CI artifact (`tables-t1-browser`, run 46255253981) expires on 2026-12-13.

| Check | Result |
| --- | --- |
| CI on `1246f2b`: 11/11 check runs `success` (`database-timezone-postgres` UTC and Africa/Cairo, `dev-launchers`, `integrated-code-qa`, `onboarding-import-grants` UTC and Africa/Cairo, `onboarding-postgres`, `postgres-and-feature-qa`, `regression`, `tables-browser`, `web-pairing`) | passed |
| CI `tables-browser`: `bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs` | 22 passed — log `browser-suite-ci-1246f2b.txt` |
| Local Node 24.15.0, env-free copy: same command | 22 passed (recorded in PR #102) |
| `node --experimental-strip-types --test apps/web/src/lib/staff/session-drawer-recovery.test.mjs apps/web/src/lib/staff/staff-error-retry.contract.test.mjs` | 21 passed (26 with `guest-menu-fab-dashboard-tables.contract.test.mjs`) |

Screenshots `tables-t1-{ar,en}-{390,1365}.png`: the session panel after stale-board recovery, Arabic RTL and English LTR.

## Documented limitations (unchanged from PR #102)

- The detail stale state cannot be reached while the session's own Close dialog is open (nothing re-reads detail behind that modal); the dialog still disables itself and the handler still checks freshness. The covered "already-open dialog" path is a board refresh failure.
- A branch change under an open modal is dispatched programmatically in one test, because the modal blocks pointer input.
- Transport observation: when the connection closed before any response byte, Chromium resent the POST by itself on a new connection; the app made one call. Server idempotency for session writes is outside T1.
- The open-session and table-save uncertain-outcome messages were inline Arabic/English strings in `TablesWorkspace` (moved to i18n resources by Tables T2).
- Backend Jest was not run locally (`ts-jest` unresolved); no backend files changed.
- The stub API proves what the UI sends and shows, not Backend authorization, branch scope or concurrency.
