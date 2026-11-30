# Phase 4.1 — Orders handoff recovery hardening: review evidence

Base: `main` merge commit `0ed4029e97171a9a7bd1d15089fd5bd65dc423b9` (T4, PR #105, closed at exact head `5ea1cc218f7bf10021af9057566e6d8bea716370` with 11 of 11 successful checks). Scope: recovery and freshness only. No backend, API, schema or dependency change. Phase 4.2–4.4 are not started. T1–T4 evidence and limitations remain in their own directories.

## What changed

- **Orders** (`OrdersWorkspace.tsx`, `lib/orders/handoff-recovery.ts`, `lib/orders/api.ts`): both `ORDER_STATUS_CHANGED` and `ORDER_INVALID_TRANSITION` (the Backend validates the transition before `expectedStatus`, so "someone already served it" answers with the latter) are conflicts, reconciled by an authoritative read. Reads are bounded (10 s) and single-flight (one in flight, at most one fresh read queued; a poll, a visible-tab refetch or a manual refresh joins the running read). The write is bounded (15 s), locked synchronously per order and never replayed. A conflict or an unknown outcome (timeout, network failure, 408, 5xx) blocks that order until a read that STARTED afterwards answers. An unchanged status after an unknown outcome is never read as "not applied": it stays blocked until a read that started 20 s after the failure, and is then shown as "unconfirmed", never as failed. The lock, the pending check and the notice are keyed by order id, so closing the detail, switching to another order and back, or switching Branch does not lose or re-enable them. A late write answer is applied to the detail only if that order is selected at that moment, and invalidates older detail reads. A Branch change bumps a generation so late list responses are dropped and closes a selected order of another Branch. The tab becoming visible refetches. A freshness pill shows the last successful update, or "Not up to date · last updated HH:MM" after a failed refresh (the last list stays on screen).
- **Tables** (`SessionDrawer.tsx`, `lib/table-sessions/api.ts`): the open session detail refreshes every 15 s while visible and when the tab becomes visible, single-flight and bounded (10 s). A background tick is skipped, never queued, while a mutation is running or a close / summary dialog is open; a read that began before a write cannot land; a failed refresh keeps the last detail, disables actions and offers Retry; the last-read time is shown.
- **Reuse, no Kitchen coupling:** the pattern follows `lib/kitchen/board-state.ts`, but Orders has its own `OrderStatus`-only module; Kitchen code is untouched.
- Existing source-grep contract tests that encoded the old Orders structure were updated to the new structure; their intents (focus return, late detail responses, one write path, disabled-while-unverified wiring, branch change clears the error, polling cadence) are preserved.

## Validation (Node `v24.15.0`)

Browser suites run the real Next.js app against in-memory stubs from an environment-free copy of the working tree (the checkout has a root `.env`), Chromium headless shell 1255, `K2_SKIP_BROWSER_INSTALL=1`.

| Check | Command | Result |
| --- | --- | --- |
| Focused unit / contract tests | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs` | 251 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | `eslint` on the Orders folder, `SessionDrawer.tsx`, `lib/orders`, `lib/table-sessions`, the touched message files, `e2e/orders-p41`, `e2e/tables-t4` and the four edited contract tests | passed |
| T1 browser | `bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs` | 22 passed ([log](t1-node24.txt)) |
| T2 browser | `bash apps/web/e2e/tables-t2/run.sh tables.spec.cjs` | 27 passed ([log](t2-node24.txt)) |
| T3 browser | `bash apps/web/e2e/tables-t3/run.sh tables.spec.cjs` | 11 passed ([log](t3-node24.txt)) |
| T4 browser (incl. drawer refresh) | `bash apps/web/e2e/tables-t4/run.sh` | 19 passed ([log](t4-node24.txt)) |
| Orders P4.1 browser | `bash apps/web/e2e/orders-p41/run.sh` | 28 passed ([log](orders-p41-node24.txt)) |
| Whitespace | `git diff --check` | passed |

Unit tests of the pure recovery rules: `apps/web/src/lib/orders/handoff-recovery.test.mjs` (11 tests): both conflict codes, timeout / network / 408 / 5xx as unknown, reads that started before the failure never answer, an unchanged status early is not proof, absence only counts for a read that covered the order's Branch, notice pruning.

## Orders browser coverage (`apps/web/e2e/orders-p41/`)

An authenticated Orders harness reuses the Kitchen K2 auth fixture and the Tables T1 hold / release conventions. Its PATCH follows the Backend's order of checks (not found → invalid transition → permission → stale status), so the common double-handoff race answers `ORDER_INVALID_TRANSITION`.

- Concurrent waiter: invalid transition and stale `expectedStatus` (both codes), English and Arabic, desktop and 390 px phone modal: explained, re-read after the failed write, one PATCH, no stale action.
- Double tap (two synchronous clicks, and `dblclick`): exactly one PATCH.
- Timeout (real 15 s) and unknown outcomes: checking → "still READY" → "unconfirmed" only after the 20 s settle window; a late-committing write is confirmed by the next read; 503 with the write committed; failed recovery reads keep actions disabled, show the stale pill and a Retry that recovers.
- Late reads: a stale list after a successful write does not restore the old status; a late detail for an order already left does not replace the open one.
- Selection changes during a pending write (success and unknown outcome), and Branch switching with a late old-Branch list.
- Visible-tab refetch, single-flight under repeated visibility events, poll cadence, freshness pill (fresh → stale with last-updated time → fresh), Arabic RTL and English LTR at 1365 and 390 px.
- Read-only permissions (no action, no PATCH) and type-aware actions: DELIVERY `READY → OUT_FOR_DELIVERY → SERVED`, never a direct serve.

Screenshots: [conflict, English desktop](p41-conflict-en-1365.png), [conflict, Arabic phone](p41-conflict-ar-390.png), [checking, Arabic phone](p41-checking-ar-390.png), [still the same, English](p41-stillsame-en-1365.png), [unconfirmed, English](p41-unconfirmed-en-1365.png), [unconfirmed, Arabic phone](p41-unconfirmed-ar-390.png), [fresh pill](p41-freshness-fresh-en-1365.png), [stale pill, Arabic desktop](p41-freshness-stale-ar-1365.png).

## Limitations

- The browser tests drive stubs; they do not prove real Backend authorization, branch isolation, database concurrency or transport behaviour, and Chromium only (no WebKit, physical device, screen reader or text-zoom testing). The "unknown outcome" tests simulate a late or never-committed write in the stub.
- An unchanged status can never prove a timed-out write did not commit; the UI therefore reports "unconfirmed" and allows a deliberate new action only after the settle window. The Backend's `expectedStatus` check prevents the same step from being applied twice; that guarantee is the Backend's and is not re-tested here.
- "Updated HH:MM" reflects the last successful list read of the open Orders page; it is not a server timestamp. Order age shown on cards is still time since `createdAt`, not time since READY (no READY timestamp exists in the list payload; not changed here).
- Tests that need real timeouts take 20–45 s each. The first `7a` late-list case proves mostly the end state because the optimistic update already hides the card.
- Open follow-ups, deliberately out of this PR: API entitlement enforcement on the Orders and Table Sessions routes, Orders list pagination, a READY-since timestamp, handoff queue / mobile one-task focus (4.2–4.3) and Tables / Dashboard links (4.4).
- Two pre-existing `no-assign-module-variable` lint errors in `session-drawer-recovery.test.mjs` (`const module` in the mount helpers) exist on `main` and were not touched.
