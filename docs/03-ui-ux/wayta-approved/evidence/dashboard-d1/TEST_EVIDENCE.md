# Phase 5 D1 — Truthful Operational States: review evidence

Status: **Merged (PR #113, not deployed).** Final head `1592d9699cbf5f86d5d0fbb31954540c0a15d248`, merged into `main` with a merge commit (guarded with `--match-head-commit`) as `d40d38ceea425df36bf97702396a8c940cd2e9ba` (parents: previous `main` `2a217f7e170a8fb0215821d9eaf1355a84ecde39` and the approved head). All 11 required CI checks were successful on that exact head. Scope was D1 only of the approved three-PR Phase 5 sequence; D2 (Action Queue and destinations) follows in its own Draft PR and D3 (adaptive workspace and responsive QA) is not started. No backend, API, schema or dependency change.

**Accepted temporary limitation (resolved in D3, see `evidence/dashboard-d3/TEST_EVIDENCE.md`):** the setup-guide reader (`setup-d1-source.ts`) keeps its `reading` flag set until a timed-out transport settles, so its Retry stays disabled for a transport that never settles (failure state stays explicit, no overlapping request). See follow-up 0 below. Unrelated GuestHero `react-hooks/set-state-in-effect` lint errors (`GuestHeroBloom.tsx`, `GuestHeroEmber.tsx`) remain a separate item and are not part of Phase 5.

## Base

Branch started from the Phase 4 closure commit `06041511c4678c743e66f93f49b10ee86bf6df68` (PR #110) as requested. Latest `origin/main` (`2a217f7e170a8fb0215821d9eaf1355a84ecde39`, which contains PRs #111 and #112, unrelated to Dashboard) was then merged into this branch with a merge commit and no conflicts. #111 and #112 changes are preserved: every existing CI workflow step is unchanged (`git diff origin/main HEAD -- .github` shows only the two additive D1 steps) and `image-review.test.mjs` from #111 still runs and passes. The Phase 4 closure documentation edits are included.

## What changed

- **Independent sources.** Orders, Table Session board, current and previous-period analytics, Restaurant QR, WhatsApp connection, WhatsApp metrics and the setup guide each carry their own loading / success / empty / failure / stale state and their own last-success timestamp (`lib/dashboard/source-state.ts`, `use-dashboard-source.ts`, `reads.ts`; `lib/staff/setup-d1-source.ts`; `lib/whatsapp-tracking/d1-*.ts`). Failure never advances a timestamp.
- **Bounded, non-overlapping reads.** Every read has a 10 s deadline and an `AbortSignal`. A transport that ignores abort still fails visibly at the deadline, but no second physical read for the same source starts until it settles (one retry is queued). The queued Retry is itself bounded: if the old transport still has not settled one deadline after Retry, the retry is dropped, the refreshing indicator ends and the explicit failure / stale state (with its last-success time) is shown again, so Retry can be used again without ever creating an overlapping request. Late responses from a previous Branch, date range, restaurant or permission scope are discarded.
- **Retry and visibility.** Retry is read-only. Tab visibility triggers a refresh; polling skips hidden tabs.
- **No false zero or all-clear.** A previous empty result is treated as unknown while it is refreshing or after a failed refresh (orders, sessions, QR, metrics, WhatsApp count, setup progress). The all-clear appears only when orders, sessions and tables/QR sources are all fresh and the member can read all three. A failed or unauthorized source is never rendered as 0, empty or all clear.
- **Authorization failures clear data.** 401 / 403 / 404 on a read removes the previously loaded data for that source (401 also uses the existing login recovery) instead of keeping it as stale.
- **READY and order age.** All actual READY orders appear in the attention card and link to Handoff with the selected Branch exactly as before. The `createdAt` lateness threshold is removed. Copy now says “Age since oldest order was created” / “Created: …”; no READY waiting time is shown.
- **Order value.** Labelled “Order value”, with visible text that it includes pending orders, excludes rejected and cancelled orders, and is not money collected (English and Arabic).
- **Channel and QR states.** Zero entitled ordering channels shows “No ordering channels included” (not “Open for orders”). Unknown QR state shows loading / not available with your permissions / could not load instead of a blank or default.
- **Scope clarity.** Status copy states that ordering controls and the Restaurant QR apply to the whole restaurant while session data follows the selected Branch scope.
- **WhatsApp.** The metrics panel and the connection read have separate gates (`analytics.view` + all Branches vs `restaurant.view` + all Branches); an analytics-only full-Branch member reads metrics without any connection request. The pairing card and panel share one in-flight connection read and a mutation barrier; pairing credentials are cleared when a replacement starts or on denial, and a denied pairing write stays latched.
- **Setup guide.** A GET cannot overwrite a newer confirmed mutation; focus/visibility during a mutation queues one read afterwards; a denied write stays latched and its action disabled even if a later read succeeds.
- Existing permissions, entitlement gates, ordering controls and Handoff links are unchanged. Cancellation `signal` options were added to existing client wrappers (`orders`, `table-sessions`, `dashboard`, `qr`, `restaurant-setup`, `whatsapp-tracking`); no endpoint changed.

## Validation

Node `v24.15.0`, npm `11.12.1`. Browser tests run the real Next.js app against in-process stubs from an environment-free copy of the working tree; the checkout's `.env` was not moved or modified.

| Check | Exact command (Node 24 first on `PATH`) | Result |
| --- | --- | --- |
| Unit and contract suites | `node --experimental-strip-types --test apps/web/src/lib/table-sessions/attention-grid.test.mjs apps/web/src/lib/staff/*.test.mjs apps/web/src/lib/orders/*.test.mjs apps/web/src/lib/kitchen/*.test.mjs apps/web/src/lib/dashboard/*.test.mjs apps/web/src/lib/whatsapp-tracking/*.test.mjs` | 351 passed (re-run on the merged head; Node `v24.15.0`) |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| ESLint | `eslint` over every modified or new file under `apps/web/src` and `apps/web/e2e` | passed |
| Whitespace | `git diff --check` | passed |
| D1 browser (isolated, env-free copy) | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-d1" K2_WEB_PORT=5944 K2_API_PORT=5945 bash apps/web/e2e/kitchen-k2/run.sh` | 26 passed |
| Existing Dashboard to Handoff browser | `K2_SKIP_BROWSER_INSTALL=1 K2_SUITE_DIR="$PWD/apps/web/e2e/dashboard-p44" K2_WEB_PORT=5954 K2_API_PORT=5955 bash apps/web/e2e/kitchen-k2/run.sh` | 6 passed |

The D1 browser suite covers per-source failure and Retry, partial failure leaving other sources intact, stale retention without all-clear or zero, empty results, unauthorized and gated sources (no request made), Branch and range switches with deliberately held late responses, held revalidation of previously empty sources, READY orders of different creation ages (no threshold), WhatsApp connection/metrics independence, analytics-only access, pairing revocation, and setup read failure, stale and denied-write cases; English desktop and Arabic RTL phone widths.

### Queued Retry when a timed-out transport never settles (review finding)

Defect: after a read timed out on a transport that ignores abort, pressing Retry queued a retry and set the source busy; if that transport never settled, `busy` never cleared, so the normal refreshing indicator spun and Retry stayed disabled indefinitely, hiding the failure state. Fix (`lib/dashboard/source-state.ts`): the queued wait is bounded by one read deadline; on expiry the queue is dropped and the unchanged failure / stale state is published with `busy = false`. A queued retry still runs once if the stuck transport settles inside that window; a transport that settles after the drop publishes nothing and starts nothing. Dispose clears the timer. No UI, API or backend change.

Regression: four new cases in `apps/web/src/lib/dashboard/source-state.test.mjs` (never-settling transport from an initial failure, with Retry pressed repeatedly; from a stale state keeping data and last success; late settle after the drop starts no read and a following explicit Retry performs one real read; dispose clears the timer). Three of them fail on the pre-fix `source-state.ts` and all pass with the fix. They run in the existing CI step "Dashboard D1 source recovery and WhatsApp safeguards" (`apps/web/src/lib/dashboard/*.test.mjs`). The existing case "a timed-out uncooperative read keeps the lock and queues only one retry" is unchanged and still passes.

An earlier full browser run (26 cases) failed one case, the denied setup write: the panel dropped its denial message when a 403 cleared the guide data. This was a component defect, fixed in `RestaurantSetupPanel.tsx`; the full run above is the post-fix result. The setup suite was also re-run alone (3 passed) before the full rerun.

The new D1 unit and browser steps were also added to `.github/workflows/wayta-feature-regression.yml`; their CI results are recorded on the Draft PR, not here.

## Limitations

- Browser tests use fixtures, not the real Backend, database, authorization or concurrency. Chromium only; no physical device, screen reader or production build.
- A transport that never settles keeps its single-flight lock for the life of the page: Dashboard sources show the explicit failure / stale state and Retry stays honest but performs no new read until the old request settles (page reload clears it). Each Retry press in that state shows the refreshing indicator for at most one deadline (10 s). The setup guide reader (`setup-d1-source.ts`) keeps its own `reading` flag set until the old transport settles, so its Retry button stays disabled in that case; this was found while reviewing and is not changed here (see follow-ups).
- The D1 browser suite was not re-run locally after the merge and the review fix; the browser results for the final head are the CI results recorded on the Draft PR.
- A transport that ignores abort can outlive a Branch/range/restaurant change (its result cannot publish); serialising across scopes would delay an authorised new scope.
- A hung WhatsApp pairing POST keeps the connection status “unknown” until it settles or the page is fully reloaded; writes are never retried or timed out automatically.
- `previousPeriod()` names comparison days with the browser calendar while the Backend resolves ranges in the Branch timezone (unchanged; see follow-ups).
- The WhatsApp metrics panel stays gated by the existing package gate (`canViewAnalytics` requires an order-receiving package), so a WhatsApp-only package with `analytics.view` does not mount it. Preserved as-is.
- Accessibility was reviewed by inspection and focused tests only; no screen-reader, text-zoom or 320–430 px matrix was run (that is D3).

## Separate follow-ups (not part of D1)

0. **Setup guide never-settling read.** `createSetupSource` leaves `reading = true` after a timeout until the old transport settles, so the setup Retry / reload buttons stay disabled for a transport that never settles. The failure state remains explicit and no overlapping request is possible; only the bounded-retry affordance used by the Dashboard sources is missing. Left untouched because the review finding was about the Dashboard queued Retry.

1. **Backend Branch-filter mismatch.** `resolveOrderBranchIdFilter` (`apps/api/src/orders/order-branch-scope.ts`) documents that an unauthorized requested Branch yields no rows, but returns all assigned Branch IDs. Affects the Orders list, Table Session board and Dashboard analytics. No cross-tenant leak demonstrated; needs its own Backend review and tests.
2. **API entitlement enforcement** on the Orders and Table Sessions routes (UI gates only today).
3. **Orders pagination.** The Orders list is read whole on every Dashboard poll and returns customer names/phones.
4. **READY-since timestamp.** No dedicated READY time exists; Dashboard shows order creation age only.
5. **Analytics timezone correctness.** Single reference Branch timezone for multi-Branch views, current offset applied to historical ranges, UTC-midnight parsing of custom dates, and browser-calendar prior-period dates.
