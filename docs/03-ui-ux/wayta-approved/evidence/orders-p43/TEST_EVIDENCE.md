# Phase 4.3 — Mobile One-task Focus: review evidence

Base: `main` merge commit `f73b8517aaa8c00764549c80197408a99bf13330` (Phase 4.2, PR #108, merged at exact head `48e8ea98bef484901b88546711fa3f0edacc7ab9` with 11 of 11 successful checks; that head merged `origin/main` `ed3acc78`, PR #106, by a plain merge commit). Scope: One-task Focus for the Handoff queue on phones. **No backend, API, schema or dependency change.** Phase 4.4 (Tables / Dashboard integration) is not started.

## What changed

- **One-task Focus** is Handoff mode below the split width (the existing `isSplit` measurement; phones 320–430 px and any other narrow workspace). Opening an order from the queue shows that one order in the existing focused order dialog, with a focus header (`HandoffFocusBar.tsx`) above the **existing** order detail (`OrderDetailContent`): queue position ("Order 2 of 7" + its group), identity, Branch, order type, items, modifiers and notes, the pinned primary action. Previous / Next walk the queue in its own order (READY, then OUT_FOR_DELIVERY, each oldest-placed first); "Back to queue" returns to the queue. Desktop split is unchanged: every focus behaviour is gated on `handoff && !isSplit`.
- **Touch targets:** Back, Previous, Next, Continue and the primary action are at least 48 px tall (the primary is full width, opt-in `largePrimaryAction`, default footer classes unchanged).
- **Stable identity during polling** (`lib/orders/handoff-focus.ts`): the focused order is its id, never its position. A poll that inserts, removes or reorders other orders changes the position text and nothing else; polls read the list, not other orders' details.
- **Someone else changes the focused order:** the screen does NOT jump. It stays on that order, explains the change ("This order is now Served and has left the handoff queue" / "… Check it before you act"), and where an action remains for this person it stays disabled until "Continue". Nothing about another order is enabled until the person chooses Previous / Next. A person's own change only pauses the order's next action briefly (the DELIVERY second step is drawn where the first button was).
- **Double taps and stale gestures:** the action of a newly opened order, the action after the person's own change and Previous / Next pause for 800 ms (one step per double tap). The tap handler re-checks, at tap time, the current hold and that the order and status the button was drawn for are still the focused ones; a late gesture is dropped, never re-aimed at another order. The existing per-order write lock (one PATCH per double tap) is unchanged.
- **Stale handlers (review follow-up).** A regression that retains the actual rendered React click handlers and invokes them after REAL polling updates (the Kitchen K3 pattern) demonstrated two issues ([failing run before the fix](stale-handlers-before-fix-node24.txt)): a stale **Continue** read the *current* guard as its expected value, so it acknowledged a newer notice's hold and cleared that notice; and a stale **Previous / Next** carried a neighbour id captured at an older render, so it moved a newer focused selection. Fixed, limited to those: **Continue is bound to the exact displayed notice** (`orderId` + `generation`); a handler for an older notice finds a different guard and does nothing, and the notice is only cleared by a Continue whose `orderId` and `generation` match it. **Previous / Next are bound to the focused order and selection generation they were drawn for**: they are refused after the selection changes, including an `A → B → A` revisit to the same order (reproduced before the generation guard), and otherwise resolve their target from the current neighbours at tap time. The primary-action handler was already safe (it carries the order and status it was drawn for) and now has a retained-handler test as well.
- **One write path, 4.1 recovery, 4.2 history:** the focus uses the one `handleTransition` (`expectedStatus`, both conflict codes, bounded reads / write, unknown outcome, order-keyed locks). Opening an order pushes a Branch-aware history entry exactly as in 4.2; Previous / Next **replace** the entry, so browser Back leaves focus for the queue instead of walking past every stepped order. Read-only access shows details and navigation with no action; DELIVERY stays `READY → OUT_FOR_DELIVERY → SERVED`.
- **Arabic RTL / English LTR** at 320, 360, 390 and 430 px: Previous / Next and their chevrons follow the reading direction; no horizontal overflow.
- **Kitchen patterns, no coupling:** the settle / confirm guard and neighbour-on-departure ideas mirror the Kitchen's one-ticket focus, re-written for orders in `lib/orders/handoff-focus.ts`; no Kitchen module or type is imported (a contract test pins this).
- The 4.2 phone test now expects the focus view (its 390 px dialog assertions were updated); five existing source-contract assertions that pinned exact text (`OrderDetailDialog` props, primary-action classes, `openOrder` guard order, `commitDetail` after a write) were updated to the new text with their intent unchanged.

## Validation (Node `v24.15.0`)

Browser suites run the real Next.js app against in-memory stubs from an environment-free checkout (this worktree has no `.env`), Chromium headless shell 1255, `K2_SKIP_BROWSER_INSTALL=1`.

| Check | Command | Result |
| --- | --- | --- |
| Focused unit / contract tests | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs` | 300 passed (286 on the 4.2 head + 14 new) |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | `eslint` on the Orders folder, `lib/orders`, `i18n/messages/orders.ts`, the new contract test, `e2e/orders-p41`, `e2e/orders-p42`, `e2e/orders-p43` | passed (exit 0) |
| Orders P4.3 browser (new) | `bash apps/web/e2e/orders-p43/run.sh` | 32 passed ([log](orders-p43-node24.txt)) |
| Orders P4.2 browser (regression) | `bash apps/web/e2e/orders-p42/run.sh` | 37 passed ([log](orders-p42-regression-node24.txt)) |
| Orders P4.1 browser (regression) | `bash apps/web/e2e/orders-p41/run.sh` | 28 passed ([log](orders-p41-regression-node24.txt)) |
| Tables T4 (4.1 drawer recovery) | `bash apps/web/e2e/tables-t4/run.sh` | 25 passed ([log](t4-regression-node24.txt)) |
| Tables T1 / T2 / T3 | `bash apps/web/e2e/tables-t{1,2,3}/run.sh tables.spec.cjs` | 22 / 27 / 11 passed |
| Whitespace | `git diff --check` | passed |

The P4.3 suite reuses the P4.1 stub and helpers (the stub's items gained optional modifiers, backwards compatible) and is added to the `tables-browser` CI job.

## Coverage (`apps/web/e2e/orders-p43/`)

- **focus:** at 320 / 360 / 390 / 430 px in English and Arabic: position and group, no Previous on the first order, identity, Branch, type, items, modifiers, customer notes, every control ≥ 48 px, primary action full width and in view, no horizontal overflow (page and dialog). Previous / Next walk the whole queue (READY then OUT_FOR_DELIVERY) with no history growth and one Back to the queue; a double tap on Next is one step; Back to queue returns focus to the opened card; RTL direction of Previous / Next.
- **actions:** DINE_IN `READY → SERVED` with exact PATCH body and a double tap sending one; a newly opened order's action is paused and a late tap sends nothing; DELIVERY two steps (the second paused after the first, never skipped); PICKUP "Mark picked up"; someone else serves the focused order (explained, same order stays, no action, no jump; Next lands on the following order with its action paused); someone else moves a delivery on (explained, new action blocked until Continue, polling does not release it, stale tap sends nothing); polling with inserts before and after the focused order keeps identity and sends no other detail read; 4.1 concurrent-waiter and unknown-outcome recovery inside focus (one PATCH, never replayed); read-only with two permission sets.
- **stale-handlers (review follow-up):** handlers retained from earlier renders and invoked after real 10 s polling updates: a stale Continue leaves a newer notice and its hold untouched (the real Continue then works); stale Previous / Next from another focused order do nothing, in both directions and after revisiting the original order (`A → B → A`); retained primary-action handlers for another order or an older status send no PATCH.
- **history:** deep link with `branch=` + `order=` (sequence limited to that Branch); queue(All) → focus → Back → Branch B → focus → Back → Back → Forward → Forward keeps Branch scope and focused order consistent; a delayed detail read of the next order that lands after leaving focus never shows; the desktop split at 1365 px has no focus bar and no pause (both delivery actions available at once).

## Screenshots

English: [320](p43-focus-en-320.png), [430](p43-focus-en-430.png), [served by me](p43-served-en-390.png), [changed by someone else](p43-changed-done-en-390.png), [4.1 conflict in focus](p43-conflict-en-390.png), [after Back / Forward](p43-history-en-390.png). Arabic RTL: [320](p43-focus-ar-320.png), [430](p43-focus-ar-430.png), [navigation at 360](p43-nav-ar-360.png).

## Limitations

- Stub-based Chromium evidence only: no real Backend authorization, Branch isolation or concurrency; no WebKit, device, screen-reader, haptics or text-zoom testing; accessibility is not claimed beyond the tested focus return, dialog and keyboard-independent behaviour above.
- The focus is the existing modal order dialog with a header (on workspaces narrower than the split width, including tablets), not a separate inline page; the pause after a step or change is a fixed 800 ms heuristic against double taps, not a guarantee against every gesture timing.
- The person's own successful change is not announced beyond the order's new status and the "Not in the handoff queue" position; an own change recovered through the 4.1 unknown-outcome path is treated like any other change and explained.
- Modifier lines in Arabic keep the existing detail's mixed-direction rendering (Latin group / option names inside an RTL line); not changed here.
- No READY-since timestamp exists, so how long an order has been ready is still not shown; the Orders list is still loaded whole; API entitlement enforcement on Orders is unchanged (separate follow-ups). Tables / Dashboard links into Handoff are Phase 4.4.
- A production `next build` was not run here.
