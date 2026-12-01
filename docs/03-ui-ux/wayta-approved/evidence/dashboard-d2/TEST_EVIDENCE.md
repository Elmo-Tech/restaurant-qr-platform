# Phase 5 D2 — Permission-aware Action Queue and Destinations: review evidence

Status: **Merged (PR #115, not deployed).** Final head `75edfdaaf898ec1419c123799a375d06d5e4a130`, merged into `main` with a merge commit (guarded with `--match-head-commit`) as `8cd8347698ce10474dca177bcbc2d7a67fd9a433` (parents: the D1 merge `d40d38ce…` and the approved head). All 11 required CI checks were successful on that exact head. Scope was D2 only of the approved three-PR Phase 5 sequence. D1 is merged (PR #113, merge commit `d40d38ceea425df36bf97702396a8c940cd2e9ba`); D3 (adaptive workspace and final Dashboard QA) follows in its own Draft PR. No backend, API, schema or dependency change; no new Service Request or payment workflow; no redesign.

## Base

Branch `feat-dashboard-d2-action-queue` started from `main` at the D1 merge commit `d40d38ceea425df36bf97702396a8c940cd2e9ba`. All D1 safeguards are preserved (see "D1 safeguards preserved").

## What changed

- **One derivation of "what this member may do".** `lib/dashboard/access.ts` (`deriveDashboardAccess`, `dashboardChannels`) replaces the inline derivation in the Dashboard page. It uses only the real capability functions over the `/auth/me` Membership (`permissions`, `allBranches`, package `features`); no code reads `role` or `roleName` (a test enforces this). New facts: `kitchen`, `viewMenu`, `acceptOrders`.
- **One place for every link.** `lib/dashboard/destinations.ts` builds each Dashboard link only when the destination page's own guard would admit the member; otherwise the value is `null` and the UI renders no link.
- **One Action Queue.** `lib/dashboard/action-queue.ts` (`buildActionQueue`, `buildQuickActions`) is pure and unit-tested; `OperationsDashboard.tsx` only maps its result to icons and copy.
- **Deduplicated pending-order work.** Pending orders appear once, in the queue. The old "Review pending orders" Quick action (which repeated the same link and count) is removed; the table-sessions entry exists only for a member who cannot read orders.
- **Kitchen entry.** A plain "Kitchen" Quick action to the existing `/kitchen` board, shown only when `kitchen.view` and the Kitchen package feature admit the member. It has no count: no Kitchen workload source exists, so none is invented.
- **Tables mismatch corrected.** Before: `tablesHref = channels.table && (access.sessions || access.tables)`, so a member holding only `sessions.view` was linked to `/tables`, whose page requires `tables.view` and refused them. Now the link needs `tables.view` and table ordering. A `sessions.view`-only member still sees the live board (their data), as read-only rows with no link and no "All tables" link.
- **Other mismatches found by the audit and fixed:** the Restaurant QR settings link (`guest-qr` page requires `restaurant.view` **and** `tables.view`; the Dashboard only checked `restaurant.view`); the "Copy guest menu link" button (Backend route needs `menu.view`; it was shown to every member).
- **Read-only wording.** Entries without a destination are plain rows (no link, no arrow, no call to action). The table-sessions entry tells only a member who can accept orders (`orders.view` + `orders.accept`) to "open the table to accept"; others read "Your access lets you see them; accepting needs another permission." The title is neutral ("awaiting acceptance"), in English and Arabic.
- **Branch context.** The selected Branch (always one of the member's authorized Branches, from the `/auth/me` Branch list) is carried to pending Orders, the Orders list ("All orders"), Handoff and Tables. Handoff and per-order READY links already carried it. Kitchen has no Branch parameter in the product, so none is added. A live-table row opens `?session=` and the Tables workspace already switches to that session's own Branch.

## Normal Orders and Tables Branch URL extension (contract)

Needed so that a Dashboard count for one Branch does not open a list for all Branches (Orders) or for the first assigned Branch (Tables). Implemented by `lib/staff/branch-scope-url.ts` (`readBranchParam`) and used by both server pages.

| Route | Parameter | Behavior |
| --- | --- | --- |
| `/staff/restaurants/{id}/orders` | `?branch=<branchId>` (with or without `status`, `sort`) | Selects that Branch as the **initial** Branch filter of the normal views. Handoff mode (`?view=handoff&branch=`) keeps its own existing parser and is unchanged. |
| `/staff/restaurants/{id}/tables` | `?branch=<branchId>` | Selects that Branch on first render instead of the first assigned Branch. `?session=` still wins for the drawer (the workspace switches to that session's Branch). |

Validation: the value is used only if it is exactly one non-empty value, matches the bounded safe id alphabet (`isValidOrderId`), **and** is one of `membership.branches` (what `/auth/me` returned for this Membership). A repeated, malformed (`../x`), unknown or foreign value is ignored and the page uses its normal default; it is never sent to the API. The parameter is an entry hint only: read once on the server, not synchronised afterwards, and never an authorization (the Backend still authorizes every request). With no parameter, behavior is unchanged and all-Branches Dashboard links are byte-identical to before (`?status=PENDING&sort=oldest`, `?view=handoff`).

## Permission → destination table (from the destination pages' own guards)

| Dashboard link | Destination guard | Dashboard condition |
| --- | --- | --- |
| Orders, pending Orders, Handoff, READY row | `orders/page.tsx`: package receives orders **and** `orders.view` | `access.orders` |
| Kitchen | `kitchen/page.tsx`: Kitchen feature, an ordering channel **and** `kitchen.view` | `access.kitchen` |
| Tables, session row | `tables/page.tsx`: table ordering **and** `tables.view` | `channels.table && access.tables` (not `sessions.view`) |
| Restaurant QR settings | `settings/guest-qr/page.tsx`: `restaurant.view` **and** `tables.view` | `access.settings && access.tables` |
| Copy guest menu link (action) | Backend `menu.view` | `access.viewMenu` |
| Mark sold out (action) | `menu.manage` with Restaurant-wide scope | `access.manageMenu` |

Audit of the four surfaces named in the task: QuickActions (pending duplicate removed; Tables link corrected; Kitchen added; copy-link gated), RecentOrders (row links come from the destinations module; "All orders" carries Branch), AttentionPanel (nullable href; no link for no destination), StatusStrip (Tables tile and Restaurant QR tile links now follow the table above; restaurant-wide switches still need `restaurant.manage` with full scope and still carry the "View only" and "applies to the whole restaurant" copy).

## D1 safeguards preserved

Source reading is untouched: per-source loading / success / empty / failure / stale state, 10 s bounded reads, single flight with the bounded queued Retry, Branch/range/restaurant-scoped keys, authorization clearing, last-success timestamps. The all-clear still requires orders, sessions and tables sources to be readable and fresh (moved verbatim into `buildActionQueue`, covered by tests). One existing contract test (`orders-priority-queue.contract.test.mjs`) pinned the old inline Dashboard strings for the Pending and READY links; it now asserts the same behavior at the new single location (`destinations.ts`).

## Validation

Node `v24.15.0`. Browser suites run the real Next.js app against in-process stubs from an environment-free git worktree (no `.env`).

| Check | Command (Node 24 first on `PATH`) | Result |
| --- | --- | --- |
| D2 unit and contract | `node --experimental-strip-types --test apps/web/src/lib/dashboard/d2-*.test.mjs apps/web/src/lib/staff/orders-priority-queue.contract.test.mjs` | 40 (D2) passed; the priority-queue contract file passes in the broad run |
| Broad unit and contract | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs apps/web/src/lib/dashboard/*.test.mjs apps/web/src/lib/whatsapp-tracking/*.test.mjs apps/web/src/lib/menu-import/image-review.test.mjs` | 393 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| ESLint | `eslint` over every modified or new `.ts/.tsx/.mjs/.cjs` under `apps/web/src` and `apps/web/e2e` | passed |
| Whitespace | `git diff --check` | passed |
| D2 browser | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-d2" K2_WEB_PORT=6144 K2_API_PORT=6145 K2_SHOT_DIR=… bash apps/web/e2e/kitchen-k2/run.sh` | 25 passed (18 behavior + 7 screenshots) |
| D1 browser (regression) | same runner, `dashboard-d1` | 26 passed |
| Dashboard→Handoff P4.4 (regression) | same runner, `dashboard-p44` | 6 passed |
| Orders P4.1 / P4.2 / P4.4-Tables (regression) | `bash apps/web/e2e/orders-p41/run.sh` / `orders-p42` / `orders-p44` | 28 / 37 / 5 passed |
| Tables T1 / T2 (regression) | `bash apps/web/e2e/tables-t1/run.sh` / `tables-t2` | 22 / 27 passed |

**Mutation check.** Restoring the old Tables condition (`access.sessions || access.tables`) makes three unit tests fail (the all-combinations guard parity test, the `sessions.view`-only destination test and the read-only queue entry test); the fixed code passes them.

### What the tests cover

- **Permission and entitlement matrices** (`d2-access-matrix.test.mjs`): all 128 permission sets × 8 package-feature combinations (1,024) assert that each Dashboard destination exists exactly when an independently modelled copy of the destination page guard admits the member; source assertions tie that model to the real pages. Custom roles: the same grants under role kinds OWNER/KITCHEN/CASHIER/MANAGER/WAITER and arbitrary names give identical access; an `OWNER`-labelled member with no grants gets nothing; `kitchen.update` alone is not Kitchen access. Read-only access exposes no mutation wording or actions; Restaurant-wide controls keep the full-scope requirement.
- **Queue and destinations** (`d2-action-queue.test.mjs`, `d2-destinations.test.mjs`): pending once; READY and pending links with Branch; no orders access means no order links; read-only table-sessions entry; unknown, refreshing and stale sources are never an all-clear; setup entries need manage permission and a destination; Kitchen is never a queue entry or a count; Branch parameter validation (foreign, repeated, malformed, outside-membership).
- **Surfaces** (`d2-surfaces.contract.test.mjs`): the Dashboard builds links only through the destinations module, no hand-written destination paths, no role reads, no count on Kitchen, plain rows for no-destination entries, D1 source wiring intact, English and Arabic keys present.
- **Browser** (`e2e/dashboard-d2`): operator, `orders.view`-only (read-only), `sessions.view`-only with the direct `/tables` visit shown to be refused, a role named Owner with no extra grants, a custom role opening Kitchen, package entitlements off, `menu.view` gating, Branch carried to Handoff and Tables, Orders `?branch=` listing only that Branch, foreign / repeated / malformed `?branch=` never reaching the API, session row across Branches, failed and stale Orders (no all-clear, Retry recovers), cross-surface Dashboard→Handoff / Kitchen / Tables and Back with no write request, every Dashboard link followed to its destination without a permission message, and Arabic RTL phone layout with no horizontal overflow.

## Screenshots

Fixture data, Chromium, written by `screenshots.spec.cjs` (full page; the fixed bottom navigation on phones overlaps the capture, which is a full-page screenshot artifact; the Next dev-tools "Insight" badge is dev-mode only).

| Case | File |
| --- | --- |
| English LTR, operator (queue, Kitchen entry, Tables) | [screenshots/dashboard-d2-01-en-ltr-operator.png](screenshots/dashboard-d2-01-en-ltr-operator.png) |
| English LTR, Garden Branch selected | [screenshots/dashboard-d2-02-en-ltr-branch-selected.png](screenshots/dashboard-d2-02-en-ltr-branch-selected.png) |
| Arabic RTL phone (390), operator | [screenshots/dashboard-d2-03-ar-rtl-phone-operator.png](screenshots/dashboard-d2-03-ar-rtl-phone-operator.png) |
| English LTR, `orders.view` only (read-only) | [screenshots/dashboard-d2-04-en-ltr-orders-read-only.png](screenshots/dashboard-d2-04-en-ltr-orders-read-only.png) |
| English LTR, `sessions.view` only (no Tables link) | [screenshots/dashboard-d2-05-en-ltr-sessions-only-no-tables-link.png](screenshots/dashboard-d2-05-en-ltr-sessions-only-no-tables-link.png) |
| Arabic RTL phone, `sessions.view` only | [screenshots/dashboard-d2-06-ar-rtl-phone-sessions-only.png](screenshots/dashboard-d2-06-ar-rtl-phone-sessions-only.png) |
| English LTR, custom role "Expo lead", Kitchen only | [screenshots/dashboard-d2-07-en-ltr-custom-role-kitchen-only.png](screenshots/dashboard-d2-07-en-ltr-custom-role-kitchen-only.png) |

CI results for the Draft PR are recorded on the PR, not here.

## Limitations

- Browser tests use fixtures and an in-process stub API, not the real Backend, database, authorization or concurrency; Chromium only; no physical device, screen reader or text-zoom run (that is D3). The capability checks mirror the destination pages' UX guards; the Backend remains the only authorization authority.
- A member holding only `kitchen.view` (a custom role without orders, sessions or analytics) does not get the operations Dashboard at all (`showOperations` is unchanged), so the Quick-action Kitchen entry is not reached by that member through the Dashboard; the sidebar remains their route. Not changed: it would alter the landing logic, which is outside D2.
- Two existing role-based decisions in the page are unchanged and are not part of the action queue: the `KITCHEN` role's landing redirect to the Kitchen board (spec #101) and the setup-guide eligibility (`OWNER` / `MANAGER` with full scope).
- The Branch `?branch=` parameter is an entry hint. Changing the Branch inside Orders or Tables afterwards does not rewrite the URL (same as `?status=` today), so a reload re-applies the entry Branch.
- When tables with waiting orders span several Branches (a member who cannot read orders), the link opens the Branch of the most urgent waiting table and the entry says so; it does not open a multi-Branch view because Tables is single-Branch by design.
- Kitchen has no Branch URL parameter, so the Kitchen entry does not carry the selected Branch.
- The shared Orders stub gained one optional, backward-compatible `membership` override (`role`, `roleName`, `allBranches`) so the suite can test custom roles; no existing suite uses it.
- Carried from D1 (accepted at D2 time): the setup-guide reader kept its Retry disabled while a timed-out transport never settled. Resolved in D3 (see `evidence/dashboard-d3/TEST_EVIDENCE.md`).
- `package.json` / lockfiles are unchanged. `node_modules` in the worktree is a local symlink to the main checkout's installation (not committed).
