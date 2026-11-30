# Phase 4.2 — Ready-first Handoff Queue & Split Workspace: review evidence

Base: `main` merge commit `6695eb1a7e7bf793a0b8712807fb23904e163047` (Phase 4.1, PR #107, merged at exact head `8f7406d2fa284a63176ab9a1f6ffc594b886df15` with 11 of 11 successful checks). Scope: a Handoff mode inside the existing Orders route. **No backend, API, schema or dependency change.** Phase 4.3 (mobile one-task focus) and 4.4 (Tables / Dashboard integration) are not started.

## What changed

- **Handoff mode** is a fourth tab of the Orders workspace (`Active | Completed | All | Handoff`), URL `?view=handoff`. No new route and no sidebar item. Active, Completed and All keep their state, filters, sorts and priority groups.
- **Queue** (`HandoffQueue.tsx`, `lib/orders/handoff-queue.ts`): `READY` group first, `OUT_FOR_DELIVERY` in its own group below. Each group is `createdAt` ascending with the order id as stable tie-breaker; an unparsable `createdAt` sorts last. Counts are exactly the grouped orders of the loaded list (the Orders list endpoint is not paginated or capped), also shown on the tab and in a summary line.
- **Order age, never READY waiting time:** every card says "Order age 42 min" and the queue carries one explicit note that this is age since the order was placed, not how long it has been ready. No lateness is derived from `createdAt` (no threshold, no badge, no warning tint); the Backend records no READY-since, which stays a separate follow-up.
- **Identity and context:** status and type badges, `Table N` (DINE_IN) or customer name + phone (PICKUP / DELIVERY), delivery zone, Branch, items and total. Customer text is isolated (`<bdi>`), the phone always reads LTR.
- **One mutation path:** the selected order opens in the existing split detail pane (focused dialog when the workspace is too narrow). Status changes use the one `handleTransition` with `expectedStatus`, the Phase 4.1 recovery (both conflict codes, bounded reads / write, unknown outcome, order-keyed locks) and the UI-only permission mirror. DINE_IN / PICKUP `READY → SERVED`; DELIVERY `READY → OUT_FOR_DELIVERY → SERVED`. A card whose status is uncertain says "Checking the latest status…".
- **URL and history** (`lib/orders/handoff-url.ts`): `?view=handoff&branch=<id>&order=<id>`. `view` counts only as exactly one `handoff`; `order` must match a bounded safe alphabet (it is interpolated into the API path), so a malformed / repeated id opens nothing, shows a notice and never reaches the API. Opening, switching and closing an order push history entries; Back / Forward replay them (a `popstate` handler reads the real `window.location`). Existence, tenant and Branch authorization of a valid-looking id stay the Backend's decision (404 shows the existing read-failure state). Outside Handoff mode the Dashboard `?order=` deep link behaves as before.
- **Branch scope is part of the Handoff URL (review follow-up).** A regression for history across Branch changes showed a real inconsistency: the Branch scope was local state, so after "open an order in Branch A → switch to Branch B → Back" the order of the other Branch re-opened while the Branch control still showed B ([failing run before the fix](history-branch-before-fix-node24.txt): 4 of 4 failed on the Branch control). Now a user Branch change is a history entry that carries the scope and the order still open in it, and Back / Forward restore both: the entry's scope is applied first (which closes an open order of another Branch), then its order. `branch` is validated like `order` (one value, bounded safe alphabet) and must additionally be one of the Membership's own authorized Branches, otherwise it is ignored (all branches) and never sent to the API. A hand-edited link whose order lies outside its Branch scope widens the scope to all branches and rewrites the entry once the detail loads, so the open order and the queue always agree. A detail read that lands after the Branch change or after Back is dropped by the existing request guard (verified with a held detail response). Authorization, URL validation and the 4.1 recovery paths are unchanged.
- **States:** loading, empty ("Nothing to hand off", zero counts), a single empty group, failed first load with Retry (never shown as "empty"), failed refresh keeping the last queue with an explicit "counts may be out of date · last updated HH:MM", read-only notice for roles without `orders.markServed`. Permission and entitlement gates are the page's existing ones, unchanged.
- **Arabic RTL / English LTR**, desktop split and 390 px phone (focused dialog, as before; the phone one-task focus is 4.3).
- Existing source-contract assertions that pinned `onClose: closeDetail` now pin `onClose: closeSelected` (closeDetail plus the URL update); their intent is unchanged.

## Validation (Node `v24.15.0`)

Browser suites run the real Next.js app against in-memory stubs from an environment-free checkout (this worktree has no `.env`), Chromium headless shell 1255, `K2_SKIP_BROWSER_INSTALL=1`.

| Check | Command | Result |
| --- | --- | --- |
| Focused unit / contract tests | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs` | 286 passed (265 on the 4.1 head + 21 new) |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | `eslint` on the Orders folder, `lib/orders`, `i18n/messages/orders.ts`, `e2e/orders-p41`, `e2e/orders-p42` | passed |
| Orders P4.2 browser (new) | `bash apps/web/e2e/orders-p42/run.sh` | 37 passed ([log](orders-p42-node24.txt)); 74 / 74 on `--repeat-each 2` |
| Orders P4.1 browser (regression) | `bash apps/web/e2e/orders-p41/run.sh` | 28 passed ([log](orders-p41-regression-node24.txt)) |
| Tables T4 (4.1 drawer recovery) | `bash apps/web/e2e/tables-t4/run.sh` | 25 passed ([log](t4-regression-node24.txt)) |
| Tables T1 / T2 / T3 | `bash apps/web/e2e/tables-t{1,2,3}/run.sh tables.spec.cjs` | 22 / 27 / 11 passed |
| Whitespace | `git diff --check` | passed |

The P4.2 suite reuses the P4.1 stub and helpers (`openOrders` gained optional `search`, `awaitCards` and `prepare` options, backwards compatible) and is added to the `tables-browser` CI job.

## Coverage (`apps/web/e2e/orders-p42/`)

- **queue:** READY above OUT_FOR_DELIVERY, `createdAt` order, exact counts 6 + 1 of 10 seeded orders, other statuses absent, order-age wording and note, no late / overdue / waiting-time text or destructive tint, identity / branch / customer / zone / type, poll keeps order and a newly READY order joins by `createdAt`, no sidebar item, Active / Completed / All unchanged. English and Arabic.
- **flow:** DINE_IN, PICKUP and the two-step DELIVERY path with the exact PATCH bodies, group move on `OUT_FOR_DELIVERY`, concurrent waiter (invalid transition), unknown outcome (503): card shows "checking", action blocked, one PATCH, double tap: one PATCH.
- **url:** valid deep link; Back / Forward through tab → order A → order B; close removes `order` and focus returns to the card; leaving Handoff closes its order; malformed / oversized / path-like / repeated ids open nothing and send no detail read; `view` variants ignored; Dashboard `?order=` untouched; unknown and out-of-Branch id → read failure, nothing disclosed; Branch change closes another Branch's order and updates the URL.
- **history-branch (review follow-up):** open an order in one Branch → switch Branch → Back → Back → Forward → Forward, for an order of the other Branch and for an order of the Branch being left, asserting after every step the Branch control, the queue count, the selected card, the detail and the URL; switching to the Branch an open order belongs to keeps it open and Back restores the wider scope; a held (delayed) detail response landing after the Branch change, and one still pending when Back and Forward are pressed, never shows the wrong order and sends no write; deep link with `branch=` (and unknown / foreign / malformed / unauthorized Branch falling back to all branches with no request for it); a hand-edited order / Branch mismatch is widened.
- **states:** loading, empty, one empty group, failed first load + Retry, stale after failed refresh and recovery, read-only (two permission sets), no `orders.view` / no ordering entitlement (no orders read), 390 px phone in both languages (dialog, URL, Back, no horizontal overflow), Arabic RTL split.

## Screenshots

English desktop: [queue](p42-queue-en-1365.png), [delivery moved to OUT_FOR_DELIVERY](p42-delivery-out-en-1365.png), [conflict](p42-conflict-en-1365.png), [checking](p42-checking-en-1365.png), [stale](p42-stale-en-1365.png), [read-only](p42-readonly-en-1365.png), [empty](p42-empty-en-1365.png), [Branch scope](p42-branch-en-1365.png), [after Back / Forward across a Branch change](p42-history-branch-en-1365.png). Arabic RTL: [queue](p42-queue-ar-1365.png), [split with selected order](p42-split-selected-ar-1365.png), [390 px phone](p42-queue-ar-390.png). English phone dialog: [390 px](p42-dialog-en-390.png).

## Limitations

- Stub-based Chromium evidence only: no real Backend authorization, Branch isolation or concurrency; no WebKit, device, screen-reader or text-zoom testing; accessibility is not claimed as verified beyond the tested keyboard / focus-return / dialog behavior.
- No READY-since timestamp exists, so the queue cannot say how long an order has been ready; this is deliberate, not an omission (separate follow-up, needs a backend change).
- The Orders list is loaded whole (no pagination); counts are exact for it. Orders list pagination remains a separate follow-up.
- API entitlement enforcement on the Orders routes stays a separate follow-up (the UI gate is unchanged).
- On a phone the order opens in the existing focused dialog; the one-task focus is Phase 4.3. Tables / Dashboard links into Handoff are Phase 4.4.
- A production `next build` was not run here; type checking and the dev-server browser suites were.
