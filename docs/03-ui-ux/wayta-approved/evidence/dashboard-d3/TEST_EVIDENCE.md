# Phase 5 D3 — Adaptive Workspace and Final Dashboard QA: review evidence

Status: **Merged (PR #116, not deployed).** Final head `95fc418b72a273f2a3e41b73f6b2e062efc6cde5`, merged into `main` with a merge commit (guarded with `--match-head-commit`) as `92444f031acb6ff49adbd0cf89bbf62bc9889370` (parents: the D2 merge `8cd83476…` and the approved head). All 11 required CI checks were successful on that exact head; the post-merge image-build workflow on `main` succeeded. The Phase 5 closure record (owner decisions, production-build smoke, pending pre-production validation) is `PHASE_5_CLOSURE.md` in this folder; the closure table below is the state at review time and is superseded by it. Scope was D3 only of the approved three-PR Phase 5 sequence. D1 (PR #113, merge commit `d40d38ceea425df36bf97702396a8c940cd2e9ba`) and D2 (PR #115, merge commit `8cd8347698ce10474dca177bcbc2d7a67fd9a433`) are merged. No backend, API, schema or dependency change. Phase 6 is not started. The unrelated GuestHero lint errors are kept separate.

## Base

Branch `feat-dashboard-d3-adaptive-workspace` started from `main` at the D2 merge commit `8cd8347698ce10474dca177bcbc2d7a67fd9a433`.

## Method: fix demonstrated problems only

Before changing any layout the Dashboard was measured, not guessed. A probe (in-page measurements: horizontal overflow, content leaving its box or the viewport, clipped text, empty grid columns, touch-target size, accessible names) ran over 4 permission profiles × English LTR / Arabic RTL × 8 widths (320, 360, 390, 430, 768, 834, 1365, 1920 px) with a stress fixture: a very long Restaurant name, very long Branch names, very long customer names (Latin and Arabic), 1,579 orders, counts up to 1,234,567 and amounts up to 98,765,432.10. The probe found no page-level horizontal scroll, and the following real defects (each was fixed, and the asserting suite below fails on the old code for them):

| Demonstrated problem | Where | Fix |
| --- | --- | --- |
| Branch selector 544 px wide inside a 320 px viewport with long Branch names; leaves the viewport | `OperationsDashboard` | `min-w-0 max-w-full flex-1` (`sm:flex-initial`, `sm:max-w-sm`); the refresh button no longer wraps away |
| KPI figures cut off ("1234567.", "98765…") and the currency leaving the card | `PeriodNumbers` | figures wrap (`overflow-wrap:anywhere`), smaller size below `sm`, no forced no-wrap; cards `min-w-0` |
| Best-seller name collapsed to "Ex…"; fixed `w-24` amount column overflowing | `Analysis` | the row wraps, names get two lines, the amount keeps its own width (`min-w-[min(6rem,100%)]`) |
| Chart Y-axis labels lost their leading digits ("00000" for 12,000,000) | `Analysis` charts | compact tick format ("12M", "3.5M"), axis width 48 |
| Customer, Branch and table names truncated to a few characters on phones | `RecentOrders`, `LiveTables` | two-line wrap (`line-clamp-2`) instead of one-line `truncate` |
| Empty right column at desktop when only one live section is visible (Orders-only, Sessions-only) | `OperationsDashboard` | `liveSectionsGrid`: two columns only when both sections render |
| Status tiles left an empty cell (4 or 5 tiles in a fixed 3-column grid) | `StatusStrip` | `tileLayout`: columns follow the tile count; a short last row's final tile spans the rest |
| Odd last attention entry left an empty cell on two-column widths | `AttentionPanel` | odd last entry spans the row |
| "All tables" / "All orders" links 28 px, range buttons 36 px, Branch select and refresh 40 px, Retry buttons small, on touch widths | `LiveTables`, `RecentOrders`, `PeriodNumbers`, `OperationsDashboard` | 44 px below 1024 px using the design system's own `ChipGroup size="lg"` and `min-h-11` |
| At 200% text: Quick-action buttons, status badges, status-tile switches, share-row figures, Branch select and the header guest-menu button leave their box or the viewport | `QuickActions`, `LiveTables`, `StatusStrip`, `Analysis`, `OperationsDashboard`, `OpenGuestMenuButton` | labels may wrap (`h-auto min-h-11 whitespace-normal`), tiles wrap their switch, rem-based minimum widths made proportional, header button label may wrap (no visual change at 100%) |
| The refresh spinner and the four loading skeletons kept animating under `prefers-reduced-motion` | `OperationsDashboard`, `AttentionPanel`, `LiveTables`, `RecentOrders`, `PeriodNumbers` | `motion-reduce:animate-none` |

The approved hierarchy is untouched and now asserted: urgent work → operational state → recent items → analytics, in DOM and in rendered order, at phone, tablet and desktop widths, in both languages. Colors, tokens and shared components are reused (no new component library, no new dependency).

## Setup-guide never-settling Retry (accepted D1 limitation, resolved)

`createSetupSource` (`lib/staff/setup-d1-source.ts`) kept `reading = true` until a timed-out transport settled, so the setup panel's Retry stayed disabled indefinitely. Now:

- A physical lock (`inFlight`) stays until the old transport settles, so reads **never overlap**. The visible `reading` flag ends at the deadline and the explicit failure / stale state (with last-success time) is published again.
- A Retry pressed while the old transport is still stuck gives visible feedback for **at most one deadline**, queues exactly one retry, and is then dropped. If the old transport settles inside that window the single queued retry runs; after the drop a late settle publishes and starts nothing, and the next explicit Retry performs a real read.
- The mutation barrier is unchanged (a read during a mutation is only queued and runs after it; a GET can never overwrite a newer confirmed mutation) and so is the denied-write latch (a 403 on a write keeps the action disabled even if later reads succeed). A separate `waiting` flag keeps the stuck-transport queue apart from the mutation queue.

Regression coverage (`setup-d1-source.test.mjs`, 12 tests): never-settling transport from an initial failure (Retry bounded, failure explicit, one physical read), from a stale state (data and last-success kept), late settle inside and after the window, mutation barrier and denied latch with a stuck transport, dispose clearing the timer. Five of these fail on the old source and all pass on the fix.

## Responsive, text-zoom, keyboard, accessibility and motion verification

All in `apps/web/e2e/dashboard-d3` (real Next.js app, in-process stub API, Chromium, env-free worktree):

| Suite | What it asserts | Result |
| --- | --- | --- |
| `responsive.spec.cjs` (68) | 4 permission profiles (full stress, Orders-only, Sessions-only, Analytics-only) × English LTR / Arabic RTL × 320, 360, 390, 430, 768, 834, 1365, 1920 px: no horizontal page overflow; no content leaving its box or the viewport; no clipped text; no empty grid column; every control named; no target below the WCAG 2.2 minimum (24 px); every Dashboard control ≥ 44 px below 1024 px; plus the hierarchy order at 390 / 1365 / 1920 in both languages | 68 passed |
| `accessibility.spec.cjs` (12) | 200% text size (rem scaled) at 390 (en, ar), 768, 1365 (en, ar): no overflow, clipping or leaving the viewport, primary entries still reachable; keyboard tab path (en 1365, ar 390): every stop has a visible focus indicator, an accessible name, lies within the viewport, regions are visited in hierarchy order, the path ends (no trap); Enter on the first urgent entry opens its destination; the sold-out dialog opens by keyboard, keeps focus inside, Escape closes and returns focus; one `main`, one `h1`, no skipped heading levels, every section and switch named, `dir` follows the locale; reduced motion (no running animation under `prefers-reduced-motion: reduce`, and animation does exist without the preference, so the check is meaningful); chart axis labels stay inside the chart and are compact figures | 12 passed |
| `screenshots.spec.cjs` (13) | review screenshots below (skipped unless `K2_SHOT_DIR` is set) | 13 written |

**Mutation check.** With only the component fixes reverted, six sampled matrix cases (full en 320, full ar 390, Orders-only en 1365, Analytics-only en 390, Sessions-only en 360, full en 1365) all failed with the demonstrated problems; with the fixes all pass.

### Validation

Node `v24.15.0` first on `PATH`.

| Check | Command | Result |
| --- | --- | --- |
| D3 unit and contract | `node --experimental-strip-types --test apps/web/src/lib/dashboard/d3-*.test.mjs apps/web/src/lib/staff/setup-d1-source.test.mjs` | passed (9 layout / contract tests and 12 setup-source tests) |
| Broad unit and contract | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs apps/web/src/lib/dashboard/*.test.mjs apps/web/src/lib/whatsapp-tracking/*.test.mjs apps/web/src/lib/menu-import/image-review.test.mjs` | 407 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| ESLint | `eslint` over every modified or new file under `apps/web/src` and `apps/web/e2e` | passed |
| Whitespace | `git diff --check` | passed |
| D3 browser | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-d3" … bash apps/web/e2e/kitchen-k2/run.sh` | 80 passed (13 screenshot cases skipped without `K2_SHOT_DIR`) |
| D2 browser (regression) | same runner, `dashboard-d2` | 18 passed |
| D1 browser (regression) | same runner, `dashboard-d1` | 26 passed |
| Dashboard→Handoff P4.4 (regression) | same runner, `dashboard-p44` | 6 passed |
| Orders P4.1 / P4.2 / P4.4-Tables (regression, shared header button) | `bash apps/web/e2e/orders-p41/run.sh` / `orders-p42` / `orders-p44` | 28 / 37 / 5 passed |
| Tables T1 / T2 (regression, shared header button) | `bash apps/web/e2e/tables-t1/run.sh` / `tables-t2` | 22 / 27 passed |

One full D3 run recorded a single timeout in a plain 500 ms wait (`ordersOnly ar 320px`, 9.9 minutes elapsed, i.e. the machine stalled); the same test and its whole group passed on rerun (8 passed).

CI results for the Draft PR are recorded on the PR, not here.

## Screenshots

Fixture data, Chromium. "Stress" = very long names and very large figures (see Method). Full-page captures; the Next dev-tools "Insight" badge is dev-mode only and the fixed phone bottom navigation overlaps full-page phone captures (a capture artifact).

| Case | File |
| --- | --- |
| English LTR 320 px phone, stress | [screenshots/dashboard-d3-01-en-320-phone-stress.png](screenshots/dashboard-d3-01-en-320-phone-stress.png) |
| English LTR 390 px phone, stress | [screenshots/dashboard-d3-02-en-390-phone-stress.png](screenshots/dashboard-d3-02-en-390-phone-stress.png) |
| Arabic RTL 320 px phone, stress | [screenshots/dashboard-d3-03-ar-rtl-320-phone-stress.png](screenshots/dashboard-d3-03-ar-rtl-320-phone-stress.png) |
| Arabic RTL 430 px phone, stress | [screenshots/dashboard-d3-04-ar-rtl-430-phone-stress.png](screenshots/dashboard-d3-04-ar-rtl-430-phone-stress.png) |
| English LTR 834 px tablet, stress | [screenshots/dashboard-d3-05-en-834-tablet-stress.png](screenshots/dashboard-d3-05-en-834-tablet-stress.png) |
| Arabic RTL 768 px tablet, stress | [screenshots/dashboard-d3-06-ar-rtl-768-tablet-stress.png](screenshots/dashboard-d3-06-ar-rtl-768-tablet-stress.png) |
| English LTR 1365 px desktop, stress | [screenshots/dashboard-d3-07-en-1365-desktop-stress.png](screenshots/dashboard-d3-07-en-1365-desktop-stress.png) |
| Arabic RTL 1920 px desktop, stress | [screenshots/dashboard-d3-08-ar-rtl-1920-desktop-stress.png](screenshots/dashboard-d3-08-ar-rtl-1920-desktop-stress.png) |
| Orders-only, 1365 px: full-width section, no empty column | [screenshots/dashboard-d3-09-en-1365-orders-only-adaptive.png](screenshots/dashboard-d3-09-en-1365-orders-only-adaptive.png) |
| Sessions-only, 1365 px | [screenshots/dashboard-d3-10-en-1365-sessions-only-adaptive.png](screenshots/dashboard-d3-10-en-1365-sessions-only-adaptive.png) |
| 200% text, 390 px | [screenshots/dashboard-d3-11-en-390-text-200-percent.png](screenshots/dashboard-d3-11-en-390-text-200-percent.png) |
| 200% text, 1365 px | [screenshots/dashboard-d3-12-en-1365-text-200-percent.png](screenshots/dashboard-d3-12-en-1365-text-200-percent.png) |
| Keyboard focus ring on the first urgent entry | [screenshots/dashboard-d3-13-en-1365-keyboard-focus.png](screenshots/dashboard-d3-13-en-1365-keyboard-focus.png) |

## Preserved contracts

- **D1:** source reading, bounded reads, single flight and the bounded queued Retry, per-source freshness, authorization clearing and the all-clear conditions are not touched (the D1 browser suite and unit suites pass unchanged).
- **D2:** permissions, destinations, queue deduplication, Kitchen entry (no counts), the Tables and QR link guards and the `?branch=` entry contract are not touched (the D2 browser suite and unit suites pass unchanged; a D3 contract test asserts the Dashboard still builds links only through the destinations module).
- Restaurant-wide control semantics and copy are unchanged.

## Limitations

- Browser tests use fixtures and an in-process stub API (no real Backend, database, authorization or concurrency), Chromium only. No physical device, no screen reader (VoiceOver / NVDA / TalkBack) pass, no production build and no real browser page-zoom run: "200% text" is rem-based text enlargement (the width stays the same), not 200% page zoom, and keyboard and accessible-name checks are programmatic, not a listening test. The Dashboard has not been run against real data volumes beyond the stress fixture.
- Extreme figures keep wrapping rather than shrinking: an 8-digit amount in a two-column KPI card at 320 px splits the number over two lines (nothing is clipped).
- The page header's "Open the menu" button (shared component, used on five pages) stays 40 px high on touch widths; it is excluded from the 44 px audit (the 24 px WCAG 2.2 floor is still enforced for it). Its label can now wrap at large text sizes. The shell's own controls (sidebar, bottom navigation, language switch) were out of scope.
- The tab path was verified in two configurations (English 1365 px, Arabic 390 px) and the dialog keyboard flow for the sold-out dialog only.
- The responsive matrix runs the four profiles above; other permission combinations are covered by the D2 matrix at the logic level, not re-run at every width.
- `package.json` / lockfiles are unchanged. `node_modules` in the worktree is a local symlink to the main checkout's installation (not committed).

## Phase 5 closure criteria

Phase 5 (Restaurant Dashboard) is closed when all of the following hold; status as of this PR:

| # | Criterion | Status |
| --- | --- | --- |
| 1 | D1 Truthful Operational States merged with all required CI checks green on its exact head | Met (PR #113, `d40d38ce…`) |
| 2 | D2 permission-aware Action Queue and destinations merged with all required CI checks green on its exact head | Met (PR #115, `8cd83476…`) |
| 3 | D3 adaptive workspace and final QA reviewed, all required CI checks green on its exact head, merged with an exact-head guard | Pending review of this PR |
| 4 | The accepted D1 setup-guide never-settling Retry limitation resolved with regression coverage and the mutation barrier / denied latch preserved | Met in this PR (pending merge) |
| 5 | Approved hierarchy (urgent work → state → recent items → analytics) preserved and asserted | Met in this PR (pending merge) |
| 6 | Layout verified at 320 / 360 / 390 / 430 / 768 / 834 / 1365 / 1920 px in English LTR and Arabic RTL with long names and large figures; 200% text, keyboard path, focus visibility, accessible names, reduced motion and touch targets verified | Met in this PR (pending merge); real-device, screen-reader and page-zoom passes are not done (see Limitations) |
| 7 | Evidence, screenshots and limitations recorded for D1, D2 and D3 | Met |
| 8 | CI on the resulting `main` after the D3 merge is green | Pending (after merge) |
| 9 | No backend, API, schema or dependency change anywhere in D1–D3 | Met (verified per PR) |
| 10 | Open follow-ups are tracked outside Phase 5 and each is explicitly accepted, scheduled or declared non-blocking by the Product Owner | **Needs an owner decision**: Backend Branch-filter mismatch (`resolveOrderBranchIdFilter`), API entitlement enforcement on Orders / Table Sessions routes, Orders pagination, a dedicated READY-since timestamp, analytics timezone correctness; the unrelated GuestHero `react-hooks/set-state-in-effect` lint errors |
| 11 | Not deployed; deployment is a separate explicit decision. Phase 6 not started | Met |

Recommended before declaring closure (not required by the criteria above, not done here): a manual pass on a real phone and tablet and with a screen reader, a production-build smoke of the Dashboard, and a decision on criterion 10.
