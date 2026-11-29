# Kitchen K4 — desktop and tablet review evidence

Base: merged K3 commit `58947f07d660d526963bdbdf622159660bf29208` (PR #99), which includes Guest Menu PR #100. Tests ran with Node `v24.15.0` and cached Chromium headless shell `1255`, using the real Next.js UI with in-process stub APIs.

| Check | Command (from repository root) | Result |
| --- | --- | --- |
| Kitchen unit and source contracts | `node --experimental-strip-types --test --test-reporter=dot apps/web/src/lib/kitchen/{board-state,ticket-view,focus,desktop-interaction}.test.mjs apps/web/src/lib/staff/kitchen-board-states.contract.test.mjs apps/web/src/lib/staff/kitchen-mobile-focus.contract.test.mjs` | 58 passed |
| Web typecheck | `npm run typecheck --workspace=apps/web` | passed |
| Focused lint | from `apps/web`: `../../node_modules/.bin/eslint src/lib/kitchen/desktop-interaction.ts src/lib/i18n/messages/kitchen.ts 'src/app/staff/restaurants/[restaurantId]/kitchen/KitchenBoard.tsx' 'src/app/staff/restaurants/[restaurantId]/kitchen/KitchenTicketCard.tsx'` | passed |
| K4 browser | `bash apps/web/e2e/kitchen-k4/run.sh kitchen.spec.cjs` | 17 passed |
| K4 screenshot capture | `K2_SHOT_DIR="$PWD/docs/03-ui-ux/wayta-approved/evidence/kitchen-k4" K2_LABEL=k4 bash apps/web/e2e/kitchen-k4/run.sh screenshots.spec.cjs` | 8 passed |
| K2 browser regression | `bash apps/web/e2e/kitchen-k2/run.sh kitchen.spec.cjs` | 13 passed |
| K3 browser regression | `bash apps/web/e2e/kitchen-k3/run.sh kitchen.spec.cjs` | 20 passed |
| Guest Menu hotfix smoke regression | `bash apps/web/e2e/guest-menu-hotfix/run.sh cart.spec.cjs contacts.spec.cjs` | 15 passed |
| Whitespace | `git diff --check` | passed |

For each Kitchen browser command `K2_SKIP_BROWSER_INSTALL=1` and `K2_CHROMIUM_EXECUTABLE="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell"` were set; the Guest command used `GH_SKIP_BROWSER_INSTALL=1` and the same executable as `GH_CHROMIUM_EXECUTABLE`.

The K4 suite exercises portrait widths 768/834, the 1023/1024 transition, landscape 1180, desktop 1280/1440 and 1920px; it resizes across the breakpoint, checks Arabic and English, stage counts, long/crowded tickets and independent keyboard-scrollable columns. A real poll during a pointer press and during held Space must not send a mutation. It also checks focus across reordering, read-only behavior and one guarded `expectedStatus` mutation. Screenshots `k4-{en,ar}-{834,1024,1280,1920}-crowded.png` are viewport captures of the same long-ticket fixture.

## Limits

The safety guard starts when the pointer or key gesture begins; it cannot know what someone intended before that point or observe a server change not yet returned by a poll. Every successful read during a gesture conservatively refuses it, even when its contents are unchanged. Native pointer cancellation or release outside the board cannot always show the explanatory message; no action is replayed. Tests use a stub, not Backend authorization or concurrency tests. No Safari/WebKit, physical tablet, screen-reader, 200% text-zoom or kitchen-distance usability session was run. Guest Menu browser validation here is the cart/contact subset; the full hotfix suite was recorded in PR #99. The prior K1–K3 evidence and limitations remain unchanged.
