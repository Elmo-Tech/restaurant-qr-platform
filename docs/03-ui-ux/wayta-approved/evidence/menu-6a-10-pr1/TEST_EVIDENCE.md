# 6A-10 PR 1 — test evidence (design-review record, DEC-079, three editor layout fixes)

Scope of this PR: the design-review evidence and the owner's decision ([DEC-079](../../../../00-product/PROJECT_DECISIONS.md), D9 revised to an optional overlay-only Product Navigator), the updated development handoff / Phase 6 plan / approved UX record, and three layout fixes in the Product editor. **The navigator is not in this PR** (it is PR 2, after this PR's review and merge approval). Frontend only: no API, schema, dependency or business-rule change. Not merged, not deployed.

## Tested head

- Base: `origin/main` `657ecbca4a8a4b1c590b6a22f7ec1b3993230f7b`.
- **Tested application head: `91167b27ef46584a15d9403b46e43fdec0276a82`** (branch `feat/menu-6a-10-review-and-editor-polish`). Every command below was run on that commit with a clean working tree.
- The PR head is later by documentation / evidence commits only (this file, its screenshots, wording in the handoff). `git diff --name-only 91167b27..<PR head> -- apps packages` is empty; the reviewer can re-check it. GitHub CI runs on the PR head itself.
- Environment: Node 24.15.0, npm workspaces, Playwright 1.65.1 / Chromium headless on macOS (overlay scrollbars), real Next.js dev server (webpack) against the in-process stub API. The stub is evidence about the UI only, not about the Backend.

## What changed in application code (3 files + tests)

| File | Change |
| --- | --- |
| `apps/web/src/app/staff/restaurants/[restaurantId]/menu/products/ProductEditor.tsx` | The sticky header publishes its real height as `--product-header-h` on the form through a `ResizeObserver`; the Guest preview column is `xl:sticky` at `0.5rem + header height + 0.75rem`, has a `max-height` of the space left, scrolls inside itself when taller, and keeps `9rem` of scroll padding so its last lines can always be scrolled above the floating Help / Guest Menu buttons. Below 1280 px nothing changes (not sticky, normal flow). |
| `apps/web/src/app/q/[publicCode]/ProductCard.tsx` | New optional prop `wrapSizes` (default `false`), documented as Staff-preview only like the existing `compact` and `previewImageUrl`: size rows may wrap and the price moves to its own line instead of the name being cut to an ellipsis. With the default the class strings are byte-identical to before, so the Guest Menu renders exactly as it did. |
| `apps/web/src/app/staff/restaurants/[restaurantId]/menu/products/ProductPreview.tsx` | Passes `wrapSizes` (the only caller that does). |
| `apps/web/e2e/menu-m0/editor-layout.spec.cjs` (+ README row) | 31 new browser cases (below). |
| `apps/web/src/lib/public-menu/product-card-preview-sizes.contract.test.mjs` | 3 contract tests: `wrapSizes` off by default, Guest classes unchanged, only the preview opts in. |

Editor and Guest preview dimensions are unchanged by design (DEC-079): the editor column stays 625 / 700 / 1116 px and the preview column 380 px at 1365 / 1440 / 1920 px (asserted).

## Results (all on the tested head)

| Check | Command | Result |
| --- | --- | --- |
| Web typecheck | `npm run typecheck:web` | exit 0 |
| ESLint on the changed files | `npm exec --workspace=apps/web -- eslint <ProductEditor.tsx, ProductPreview.tsx, ProductCard.tsx, editor-layout.spec.cjs>` | exit 0, no findings |
| Web unit and contract tests | `node --test apps/web/src/lib/menu/*.test.mjs apps/web/src/lib/public-menu/*.test.mjs` | 207 tests, 207 pass (includes the 3 new) |
| **Menu & Products browser suite, whole** | `bash apps/web/e2e/menu-m0/run.sh` | **491 passed, 0 failed** (460 existing + 31 new), 10.9 min |
| New spec on the **pre-fix** app files | the same spec with the three app files from `657ecbca` restored, then restored again | **28 of 28 defect cases fail** (the 3 width-preservation cases pass before and after, by design) |
| Diff hygiene | `git diff --check 657ecbca..HEAD` | clean |
| Scope | `git diff --name-only 657ecbca..HEAD -- apps/api packages prisma package.json package-lock.json apps/web/package.json` | empty (no API, schema, dependency or package change) |

Also unchanged and still passing inside the 491: the 6A-1 safe-save and leave-guard cases, the 6A-5 mobile editor cases, the 6A-2 / 6A-3 list cases, and the responsive 320 / 390 / 1365 EN / AR cases.

## What the new browser cases assert

For EN LTR and AR RTL at 1365×768, 1440×900 and 1920×1080 (a product with three sizes, one with a long name, and a 15 % discount):

1. **Header / preview overlap:** after scrolling, the preview's top is at or below the header's bottom edge, its bottom is inside the viewport, there is no horizontal overflow, and the published `--product-header-h` equals the header's real height.
2. **Help launcher:** with the preview scrolled to its end (Card view and Product page view) the last line ends above the floating buttons' band (136 px from the bottom) and does not intersect the Help launcher's rectangle.
3. **Size names:** each size name is shown in full (`scrollWidth ≤ clientWidth`, no ellipsis) and each price row stays inside the card; plus the Arabic content language of the preview (Arabic size names, right-to-left card).
4. **Unchanged stacked layout** at 1024 / 768 / 390 / 320 px, EN and AR: the preview is `position: static`, not internally scrollable, no horizontal overflow, whole size names, Save reachable.
5. **Dimensions:** the editor column is 625 / 700 / 1116 px and the preview card 380 px at 1365 / 1440 / 1920 px.
6. A product without sizes keeps its single price and the same preview geometry.

## Screenshots (before = pre-fix app files, after = the tested head; same spec, same data)

| Defect | Before | After |
| --- | --- | --- |
| Header over the preview, 1365 EN | ![](screenshots/before-en-1365-scrolled.png) | ![](screenshots/after-en-1365-scrolled.png) |
| Header over the preview, 1440 AR RTL | ![](screenshots/before-ar-1440-scrolled.png) | ![](screenshots/after-ar-1440-scrolled.png) |
| Header over the preview, 1920 EN | ![](screenshots/before-en-1920-scrolled.png) | ![](screenshots/after-en-1920-scrolled.png) |
| Size names, 1365 EN (preview column) | ![](screenshots/before-en-1365-sizes.png) | ![](screenshots/after-en-1365-sizes.png) |
| Size names, 1440 AR RTL (preview column) | ![](screenshots/before-ar-1440-sizes.png) | ![](screenshots/after-ar-1440-sizes.png) |
| Help button over the end of the preview, 1365 EN | ![](screenshots/before-en-1365-preview-end-card.png) | ![](screenshots/after-en-1365-preview-end-card.png) |
| Help button over the end of the preview, 1440 AR | ![](screenshots/before-ar-1440-preview-end-card.png) | ![](screenshots/after-ar-1440-preview-end-card.png) |
| Product page view, end of the preview, 1440 EN | ![](screenshots/before-en-1440-preview-end-page.png) | ![](screenshots/after-en-1440-preview-end-page.png) |

After only: [Arabic content language, size names, 1440](screenshots/after-arabic-content-sizes-1440.png); stacked layout unchanged — [390 EN](screenshots/after-en-390-stacked.png), [390 AR](screenshots/after-ar-390-stacked.png), [1024 EN](screenshots/after-en-1024-stacked.png), [1024 AR](screenshots/after-ar-1024-stacked.png).

The "before" shots of the Product-page view at 1365 and of the stacked layouts are not included: on the pre-fix files those cases stop at their first failing assertion, before the screenshot line.

## Design notes and accepted limits

- **Why the preview scrolls inside itself.** A sticky element taller than the viewport cannot be reached below its visible part; the Product page view of the preview is taller than any of the measured viewports. It now scrolls inside the available space, with the closing notes reachable above the floating buttons. A preview shorter than the space left shows no scrollbar.
- **Why a `wrapSizes` prop and not a change to the Guest card.** The preview renders the real Guest `ProductCard`. The truncation comes from a card layout that is also what a phone shows, but the preview column is narrower than a phone, so the Staff preview wraps and the Guest Menu is left exactly as it was (a Guest Menu change would be a separate, Guest-facing decision).
- **Not verified:** physical device, Windows classic scrollbars (about 15–17 px narrower; geometry is asserted relative to the measured header and viewport, not to absolute widths, except the three dimension cases which use overlay scrollbars), real page zoom, screen reader, Safari / Firefox. The Guest Menu browser suite (`apps/web/e2e/guest-menu-hotfix`) was not run; the unchanged Guest card is covered by the contract test, not by a browser case. A production `next build` was not run locally; CI covers it.
- **Stub API only.** Nothing here claims Backend behaviour.
- One unrelated observation, not changed: the sticky section anchors still use a fixed `scroll-mt-40` (160 px) while the header is about 150 px; a header that wraps onto more lines would cover the top of a scrolled-to section by the extra height. Not part of the three defects.
