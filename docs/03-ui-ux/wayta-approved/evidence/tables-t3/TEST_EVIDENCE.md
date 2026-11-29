# Tables T3 — responsive session detail: review evidence

Base: `main` merge commit `153d74effb9b6a84842e57b5da2d48410391d250` (T2 PR #103, head `881a5a80791be809dfd7367c76d98519e582a6b7`, 11 successful CI checks). T1 and T2 evidence and limitations remain in their existing evidence directories and PRs.

Node `v24.15.0`, Chromium headless shell 1255, real Next.js app with the T1 in-memory stub and T2 crowded fixture, from env-free copies. Browser commands used `K2_SKIP_BROWSER_INSTALL=1` and `K2_CHROMIUM_EXECUTABLE` pointing to the cached Chromium headless shell.

| Check | Command | Result |
| --- | --- | --- |
| T1/T2 unit and source contracts | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/tables-attention-grid.contract.test.mjs apps/web/src/lib/staff/session-drawer-recovery.test.mjs apps/web/src/lib/staff/staff-error-retry.contract.test.mjs apps/web/src/lib/staff/guest-menu-fab-dashboard-tables.contract.test.mjs` | 40 passed |
| T3 browser | `bash apps/web/e2e/tables-t3/run.sh tables.spec.cjs` | 11 passed (`t3-browser-node24.txt`) |
| T1 browser | `bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs` | 22 passed (`t1-regression-node24.txt`) |
| T2 browser | `bash apps/web/e2e/tables-t2/run.sh tables.spec.cjs` | 27 passed (`t2-regression-node24.txt`) |
| Typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | `cd apps/web` then `../../node_modules/.bin/eslint 'src/app/staff/restaurants/[restaurantId]/tables/TablesWorkspace.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/TableCard.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/SessionDrawer.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/BillPrintDialog.tsx' 'src/app/staff/restaurants/[restaurantId]/tables/trapDialogTab.ts' src/lib/i18n/messages/tables.ts e2e/tables-t3 e2e/tables-t1/tables.spec.cjs` | passed |

T1/T2 browser runs preceded the final modal z-index correction and the added T3 summary test; T3 was rerun after those changes and the gesture timer's unmount guard. The T3 run preceded only clearing the interrupted-gesture notice on branch switch. CI runs the complete T1, T2 and T3 browser suites.

T3 browser coverage includes desktop split in Arabic RTL and English LTR, a focused phone modal, keyboard focus trapping and nested confirmation Escape, retained session on resizing, search/filter context and selection, independent scrolling, cross-branch deep links and history, and interrupted pointer/Space gestures across polling. The separately run summary case uses a browser fixture, tests its nested modal focus trap and print invocation; it does not prove the backend audit event.

Screenshots: `t3-en-1920-split.png`, `t3-ar-1920-split.png`, `t3-ar-360-modal.png`.

## Limitations

- The split threshold uses the measured workspace width (at least 1000 CSS pixels), not device classification. A resize changes presentation without remounting the detail, but actual device and text-zoom usability have not been tested.
- A board refresh intersecting a pointer or keyboard gesture is conservatively refused even when the data did not change; the user must retry. No unseen server change can be detected before a read.
- Browser tests use a stub and Chromium only, not real backend authorization, network concurrency, Safari/WebKit, physical devices or screen readers. The print invocation was mocked, not a physical print.
- T1's transport-level browser resend and other documented T1/T2 limitations remain unchanged.
