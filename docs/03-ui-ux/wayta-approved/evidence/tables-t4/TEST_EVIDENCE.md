# Tables T4 — ready-order context: review evidence

## T3 closure and base

PR [#104](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/104) was checked at exact head `35b17939ffa88044c44f9e60b1fc2bae8e45996b`: all 11 checks were completed successfully. It was marked ready and merged with `gh pr merge 104 --merge --match-head-commit 35b17939ffa88044c44f9e60b1fc2bae8e45996b`. Both the PR merge commit and the `main` ref were verified as `c9c46f5d595aa7d1f645c8dc67015b6032869c2a`, the T4 base. Existing T1–T3 evidence and limitations remain unchanged.

The successful T3 checks were: `onboarding-import-grants (UTC)`, `onboarding-import-grants (Africa/Cairo)`, `postgres-and-feature-qa`, `regression`, `integrated-code-qa`, `web-pairing`, `tables-browser`, `onboarding-postgres`, `database-timezone-postgres (UTC)`, `database-timezone-postgres (Africa/Cairo)`, and `dev-launchers`. Their individual job links and conclusions remain on PR #104.

## T4 validation

Node `v24.15.0`; browser suites used Chromium headless shell 1255, real Next.js and an in-memory stub, in environment-free copies because the working checkout contains a root `.env`. The checkout's `.env` was not modified. Browser runs used `K2_SKIP_BROWSER_INSTALL=1`; T1–T3 also set `K2_CHROMIUM_EXECUTABLE` to the cached shell.

| Check | Command | Result |
| --- | --- | --- |
| Focused unit / contracts | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/tables-attention-grid.contract.test.mjs apps/web/src/lib/staff/session-drawer-recovery.test.mjs apps/web/src/lib/staff/staff-error-retry.contract.test.mjs apps/web/src/lib/staff/guest-menu-fab-dashboard-tables.contract.test.mjs` | 44 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused source lint (from `apps/web`) | `../../node_modules/.bin/eslint 'src/app/staff/restaurants/[restaurantId]/tables/SessionDrawer.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/TablesWorkspace.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/page.tsx' src/lib/i18n/messages/sessions.ts` | passed |
| T1 browser | `bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs` | 22 passed ([log](t1-node24.txt)) |
| T2 browser | `bash apps/web/e2e/tables-t2/run.sh tables.spec.cjs` | 27 passed ([log](t2-node24.txt)) |
| T3 browser | `bash apps/web/e2e/tables-t3/run.sh tables.spec.cjs` | 11 passed ([log](t3-node24.txt)) |
| T4 browser | `bash apps/web/e2e/tables-t4/run.sh tables.spec.cjs` | 5 passed ([log](t4-node24.txt)) |
| Whitespace | `git diff --check` | passed before commit |

T4 tests cover Arabic RTL and English LTR, phone and desktop, READY emphasis and its existing Orders deep-link target, denied `orders.view`, the entitlement gate, and switching sessions while a READY → SERVED mutation is pending, followed by authoritative recovery without a repeated write. Focused tests also cover expected status, type-aware delivery, branch and stale-read guards. T4 is included in the standard `tables-browser` CI job.

Screenshots: [English desktop READY](t4-en-1920-ready.png), [Arabic phone READY](t4-ar-360-ready.png), [English recovered SERVED](t4-en-recovered-served.png).

## Limitations

- The in-memory browser stub does not prove real Backend authorization, tenant/branch isolation, database concurrency or transport behavior. The stub lacks Orders endpoints: the browser test checks the exact existing deep-link URL but does not navigate to a real Orders detail.
- Browser testing was Chromium only; physical devices, Safari/WebKit, screen readers, text zoom and formal accessibility compliance were not tested. The T1–T3 evidence limitations remain applicable.
- The first attempted T4 browser run used Node 26; it was rerun successfully on Node 24 as recorded above. Initial lint attempts used an incorrect executable path and then the wrong working directory; corrected focused source and browser-suite lint commands passed.
- No backend, API, schema, dependency or deployment changes were made. CI on the T4 PR must still complete independently.
