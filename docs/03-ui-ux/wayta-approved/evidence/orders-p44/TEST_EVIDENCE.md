# Phase 4.4 — Tables and Dashboard Handoff integration: review evidence

## Phase 4.4 closure

On 2026-11-30, PR [#110](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/110) was verified at exact head `df3a2dd36991a7feefcce9ec1662dddd8ecb6240`, with all 11 reported checks completed successfully. After it was marked ready, the head and checks were rechecked; it was merged with `gh pr merge 110 --merge --match-head-commit df3a2dd36991a7feefcce9ec1662dddd8ecb6240`. The PR merge commit and remote `main` were verified as `06041511c4678c743e66f93f49b10ee86bf6df68`, with the approved head as second parent. The successful checks were `onboarding-import-grants (UTC)`, `onboarding-import-grants (Africa/Cairo)`, `postgres-and-feature-qa`, `regression`, `integrated-code-qa`, `web-pairing`, `tables-browser`, `onboarding-postgres`, `database-timezone-postgres (UTC)`, `database-timezone-postgres (Africa/Cairo)`, and `dev-launchers`; individual job links and conclusions remain on PR #110. Phase 4 is complete; merge does not imply deployment. The historical validation, failures and limitations below are unchanged.

## Phase 4.3 closure and base

PR [#109](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/109) was checked at exact head `5084ef53d94ceab439f07eb6990cc98d327ee3d5`: all 11 reported checks were completed successfully. It was marked ready and merged using `gh pr merge 109 --merge --match-head-commit 5084ef53d94ceab439f07eb6990cc98d327ee3d5`. The PR merge commit and `main` were both verified as `6a092a862da9a4b8bd503212d0d3da15b401a35b`; the merge commit has the approved head as its second parent. Merge does not imply deployment.

The successful checks were `onboarding-import-grants (UTC)`, `onboarding-import-grants (Africa/Cairo)`, `postgres-and-feature-qa`, `regression`, `integrated-code-qa`, `web-pairing`, `tables-browser`, `onboarding-postgres`, `database-timezone-postgres (UTC)`, `database-timezone-postgres (Africa/Cairo)`, and `dev-launchers`. Individual job links and conclusions remain on PR #109.

## Scope

- A READY round in a fresh, matching Tables session links to the existing Orders Handoff mode with the authoritative session Branch and Order IDs. Existing `orders.view` and entitlement gates, stale-read guards and session mutation recovery remain in place.
- The existing Dashboard READY attention action opens Handoff with the selected Branch when one is selected. READY recent-order rows open Handoff with the order's own Branch and Order IDs; non-READY rows and other Orders links retain their previous destinations.
- The existing Handoff URL validation, Membership Branch scope, desktop split, mobile One-task Focus, history, and guarded mutation paths remain authoritative. No backend, API, schema or dependency changes, board-wide READY counts, READY-since timestamps or new ready-wait urgency indicators are introduced.

## Review follow-up — Back-to-queue synchronization

The initial PR head reproduced a close regression: `closeSelected()` closed the detail, but gated the Handoff URL update on `handoff` and `urlOrderId` captured from `useSearchParams` at render. Native `pushState` / `replaceState` can update `window.location.search` before the router hook catches up, so a fast close could see a captured null order while the browser URL already named an order. The dialog closed but the URL still selected it.

The targeted fix parses the **current browser URL** with the existing `parseHandoffSearchParams` when closing, then uses the unchanged `closeDetail` and `pushHandoffUrl` paths. The latter preserves the authorized current Branch and pushes the queue entry; Previous / Next still replace the focused entry. Request invalidation, per-order pending writes and checks, and normal non-Handoff Orders navigation are unchanged. The original failure and five-repeat failure remain below as historical evidence; post-fix verification is recorded separately.

## Validation

Node `v24.15.0`, npm `11.12.1`. Browser tests run the real Next.js app against in-memory stubs in isolated environment-free copies; the checkout's existing `.env` was not moved or modified. Chromium headless shell, `K2_SKIP_BROWSER_INSTALL=1`.

| Check | Exact command (Node 24 on `PATH`) | Result |
| --- | --- | --- |
| Focused unit / contract suite | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs` | 300 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Tables T4 browser | `K2_WEB_PORT=4914 K2_API_PORT=4915 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/tables-t4/run.sh` | 25 passed ([log](tables-t4-node24.txt)) |
| Tables to Handoff browser | `K2_WEB_PORT=4934 K2_API_PORT=4935 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p44/run.sh` | 5 passed ([log](tables-handoff-node24.txt)) |
| Dashboard to Handoff browser | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-p44" K2_WEB_PORT=4924 K2_API_PORT=4925 bash apps/web/e2e/kitchen-k2/run.sh` | 6 passed ([log](dashboard-handoff-node24.txt)) |
| Existing P4.3 browser regression | `K2_WEB_PORT=4914 K2_API_PORT=4915 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p43/run.sh` | **31 passed, 1 failed** ([log](orders-p43-regression-node24.txt)); Back to queue closed the dialog but left `order=` in the URL. At that original PR head, Orders source, Orders library and P4.3 tests were unchanged from the verified base. |
| Existing P4.3 failure reproduction | `K2_WEB_PORT=4914 K2_API_PORT=4915 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p43/run.sh focus.spec.cjs --grep 'Back to queue returns' --repeat-each=5` | **5 failed** with the same URL mismatch ([log](orders-p43-history-repeat-node24.txt)). Historical pre-fix reproduction; see the review follow-up above for the targeted correction. |
| Whitespace | `git diff --check` | passed |

The cross-surface tests cover read-only access, selected and order-specific Branch scope, denied `orders.view` / ordering entitlement, stale source and destination states, Back / Forward, normal non-READY Orders links, Arabic RTL / English LTR, and desktop / phone. T4 also exercises session recovery and both conflict codes. The initial Dashboard run timed out on cold compilation; the suite now warms both destinations. A subsequent stale DELIVERY assertion expected “Served” instead of the existing type-aware “Delivered” label; the assertion was corrected before the passing full rerun.

## Post-fix validation (Node `v24.15.0`)

| Check | Command | Result |
| --- | --- | --- |
| Previously failing test, assertions unchanged | `K2_WEB_PORT=4914 K2_API_PORT=4915 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p43/run.sh focus.spec.cjs --grep 'Back to queue returns' --repeat-each=5` | 5 passed ([log](orders-p43-close-fixed-repeat-node24.txt)) |
| Complete P4.3 suite | `K2_WEB_PORT=4914 K2_API_PORT=4915 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p43/run.sh` | 38 passed ([log](orders-p43-close-fixed-full-node24.txt)), including six new close-navigation cases |
| Focused unit / contracts | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs` | 300 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint (from `apps/web`) | `../../node_modules/.bin/eslint 'src/app/staff/restaurants/[restaurantId]/orders/OrdersWorkspace.tsx' e2e/orders-p43/close-navigation-regression.spec.cjs` | passed |
| P4.1 recovery browser | `K2_WEB_PORT=4934 K2_API_PORT=4935 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p41/run.sh` | 28 passed ([log](orders-p41-close-fix-node24.txt)) |
| P4.2 Handoff browser | `K2_WEB_PORT=4924 K2_API_PORT=4925 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p42/run.sh` | 37 passed ([log](orders-p42-close-fixed-full-node24.txt)) |
| Tables to Handoff | `K2_WEB_PORT=4934 K2_API_PORT=4935 K2_SKIP_BROWSER_INSTALL=1 bash apps/web/e2e/orders-p44/run.sh` | 5 passed ([log](tables-handoff-close-fix-node24.txt)) |
| Dashboard to Handoff | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-p44" K2_WEB_PORT=4924 K2_API_PORT=4925 bash apps/web/e2e/kitchen-k2/run.sh` | 6 passed ([log](dashboard-handoff-close-fix-node24.txt)) |

The first post-fix P4.3 run, concurrent with other local dev servers, passed 37 of 38: the retained-handler test lost its `window.__stale` state during navigation ([log](orders-p43-close-initial-node24.txt)); the dev-server log also reported router initialization and hydration errors. The unchanged full suite then passed serially. An initial parallel P4.2 run similarly passed 36 of 37 before `page.addStyleTag` encountered a destroyed navigation context ([log](orders-p42-close-initial-node24.txt)); its unchanged full suite also passed serially. These observations do not establish the underlying cause of those test-run interruptions.

## Limitations

- Browser tests use real Next.js with in-memory fixtures, not real Backend authorization, database isolation or concurrency. Chromium only; no physical-device, screen-reader or production-build testing. No deployment or Phase 5 work was performed.
- The pre-existing Dashboard READY attention card selects older orders by `createdAt`; this is order age, not time since READY. The card's existing threshold and copy are unchanged. A true READY-since timestamp remains a separate follow-up.
- Orders list pagination and API entitlement enforcement on Orders and Table Sessions remain separate follow-ups; existing UI entitlement and Membership checks are preserved.
