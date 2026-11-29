# Tables T2 — Attention-first Grid: review evidence

Base: `main` at `22d74783e9762c15ff070170f47b48d06efb11a3` (Tables T1, PR #102). Approved direction: *Tables & Service — Attention First + Smart Table Grid* (`WAYTA_RESTAURANT_UX_MASTER_PLAN.md`). Tests ran with Node `v24.15.0` and cached Chromium headless shell `1255`, using the real Next.js UI against the Tables T1 in-memory stub API, from an env-free copy of the working tree.

| Check | Command (from repository root) | Result |
| --- | --- | --- |
| T2 pure rules and source contracts, T1 contracts | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/tables-attention-grid.contract.test.mjs apps/web/src/lib/staff/session-drawer-recovery.test.mjs apps/web/src/lib/staff/staff-error-retry.contract.test.mjs apps/web/src/lib/staff/guest-menu-fab-dashboard-tables.contract.test.mjs` | 40 passed — `unit-tests-node24.txt` |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | from `apps/web`: `../../node_modules/.bin/eslint 'src/app/staff/restaurants/[restaurantId]/tables/' src/lib/table-sessions/ src/lib/staff/tables-attention-grid.contract.test.mjs src/lib/i18n/messages/tables.ts src/lib/i18n/messages/sessions.ts e2e/tables-t2 e2e/tables-t1` | passed |
| T2 browser | `bash apps/web/e2e/tables-t2/run.sh tables.spec.cjs` | 27 passed — `browser-suite-t2-node24.txt` |
| T1 browser regression | `bash apps/web/e2e/tables-t1/run.sh tables.spec.cjs` | 22 passed — `browser-suite-t1-regression-node24.txt` |
| Whitespace | `git diff --check` | passed |

For both browser commands `K2_SKIP_BROWSER_INSTALL=1` and `K2_CHROMIUM_EXECUTABLE="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell"` were set; screenshots were written with `K2_SHOT_DIR`.

## What the T2 browser suite covers

- **Crowded grid (25 tables)**: pending → open session → available → ordering closed → inactive, each in natural number order; the attention banner counts tables and orders from the board; card identity, session age, pending band, accepted total; QR ordering, table availability and session lifecycle shown as separate facts; no paid / balance / ready wording.
- **Filters, counts, search**: every chip count equals what that chip shows, under search too; Arabic-Indic digits; no-match and Clear filters; “Show these tables”.
- **Polling**: a new pending order moves its table up when nobody uses the grid; with keyboard focus or pointer activity in the grid a refresh updates card content but not positions, a held-positions notice appears, a tap reaches the intended table, and positions catch up on “Update positions” or about 3 s after the pointer and focus leave.
- **Branch**: context, counts, attention and filter follow a branch switch; a single-branch member still sees the branch name.
- **Permissions**: read-only (view note, attention order kept, no Open / Close / New Table / order action, zero mutations); no `sessions.view` (tables and QR only, natural order, no session data or filters).
- **States**: first board read in flight (no cards jump), empty branch, failed table list with Retry, failed first board read (no session data or actions, Retry restores attention order), stale board (kept for reference, no mutating actions), table ordering switched off (“View-only menu”, distinct from “Ordering closed”).
- **Responsive**: Arabic RTL and English LTR at 360, 390, 768, 1024, 1365 and 1920 px — direction, 1/1/2/2/3/4 columns, the first card at the inline start, one scrollable filter row on phones, no horizontal overflow.

## Screenshots

| File | What |
| --- | --- |
| `before-t2-en-1365-crowded.png`, `before-t2-ar-390-crowded.png` | Same crowded fixture on `main` before T2 |
| `t2-{en,ar}-{390,1365,1920}-crowded.png`, `t2-ar-360-crowded.png`, `t2-en-768-crowded.png` | After T2, viewport captures |
| `t2-en-1365-held.png` | Positions held after a refresh while keyboard focus is in the grid; table 12 already shows its new pending order in place |
| `t2-en-1365-read-only.png` | Read-only member |

## Limits

- Ordering inside a group is by table number on purpose (no pending-order age exists on the board, and counts would make cards move on every refresh). Nothing new is read from the Backend; ready-order counts, payment states and service requests are not shown because the board does not carry them.
- The hold covers keyboard focus and pointer / wheel / touch activity inside the grid. Someone reading the grid without touching it for more than 3 s is not detectable; a refresh can then move cards, and only an actual group change moves one.
- During a background refresh, Open / Close stay in place but are `aria-disabled` until the read settles (T1 still hides them while the board is failed or stale).
- The stub proves what the UI sends and shows, not Backend authorization, branch scope or concurrency. No Safari/WebKit, physical device, screen-reader or 200% zoom session was run.
- `SessionActionDialogs.tsx` still has one inline Arabic/English string (the stale-board hint in the Open session dialog); that file is not touched by T2.
