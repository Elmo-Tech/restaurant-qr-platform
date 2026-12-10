# 6A-10 PR 2 — test evidence (optional overlay-only Product Navigator, measured section-jump offsets)

Scope of this PR ([#137](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/137), merged 2026-12-09): the optional, collapsed-by-default, overlay-only Product Navigator of [DEC-079](../../../../00-product/PROJECT_DECISIONS.md) (revised D9) in the Product editor, and the section-jump offset that now follows the measured sticky header height. PR 1 ([#136](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/136)) is merged; this PR is based on its merge commit. Frontend only: no API, schema, dependency or business-rule change. **Merged** at `46a8847aa333a6e8801315d0a39643603cc2e180` after owner approval of `1b48d0409e1805b3bf335e77f53af1c01f8b2da8`; verified 15/15 CI, 575/575 Menu and 71/71 Help browser on Node 24. Production deployment not authorized or verified. D7 (import approve default ACTIVE) is untouched; 6B, F3, F4 and Loyalty are not started.

## Tested head

- Base: `origin/main` `31b1b9453934aa99fac4da5505d2feffca7f0b27` (the #136 merge).
- **Tested application head: `55b7ead375742d9ae8159f4b7ca3d49f432e47c9`** (branch `feat/menu-6a-10-product-navigator`). Every command below was run on that commit with a clean working tree except for the documentation files of this folder, the handoff, the Phase 6 plan, the approved UX record and DEC-079 (written while the suites ran; none is read by any test).
- The PR head is later by documentation / evidence commits only: `git diff --name-only 55b7ead3..<PR head> -- apps packages .github` is empty (re-check it). GitHub CI runs on the PR head itself.
- Environment: **Node v26.7.0** (the only Node installed on the machine that produced this evidence; the repository engine is `>=24 <25` and CI uses Node 24 — see limits), npm 11.19, Playwright 1.65.1 / Chromium headless on macOS (overlay scrollbars), real Next.js dev server (webpack) against the in-process stub API. The stub is evidence about the UI only, not about the Backend.

## What changed in application code

| File | Change |
| --- | --- |
| `apps/web/src/lib/menu/product-navigator.ts` (new) | The pure rules: scope (the current product's Menu), Menu order (Category, then `displayOrder`, then name), merge of the editor's own newest copy of the current product, search (every word, name or description, case-insensitive, Arabic diacritics / alef / yaa / taa-marbuta spellings), Category filter, previous / next inside the product's Category. No React, no network. |
| `apps/web/src/app/staff/restaurants/[restaurantId]/menu/products/ProductNavigator.tsx` (new) | The Products button, the overlay panel, the previous / next links. Rendered only at >= 1024 px (`matchMedia`), nothing below it. |
| `.../products/ProductEditor.tsx` | Renders the navigator in the existing header's Back-to-Menu row (edit mode, loaded catalogue only); builds each link with the existing `withMenuContext`; the six section cards' fixed `scroll-mt-40` (160 px) becomes `scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)]`, the same measured `--product-header-h` the sticky Guest preview already uses (PR 1). |
| `apps/web/src/lib/i18n/messages/product.ts` | 25 `product.navigator.*` strings, English and Arabic (the type forces key parity). |
| `apps/web/src/lib/menu/product-navigator.test.mjs` (new), `apps/web/e2e/menu-m0/product-navigator.spec.cjs` (new) + README row | 12 unit tests and 84 browser cases. |
| `.github/workflows/wayta-feature-regression.yml` | Registers the new unit test and lints the two new source files, next to the other `lib/menu` entries. |

How the requirements are met:

- **Overlay only, no layout change.** The panel is `position: absolute` under the header (up to 26 rem wide, anchored to the inline start); it takes no space when closed or open. There is no docking, pinning or split. The new controls sit in the header's existing Back-to-Menu row, so the header keeps its 150 px height.
- **No data of its own.** It lists the catalogue the editor already loaded; opening it makes **zero** requests (asserted). A catalogue that fails to load never reaches the header: the editor shows its own error and Retry (asserted), so there is no navigator-specific loading or failure state to get wrong.
- **Real routes, one guard.** Every row and previous / next is a `<Link prefetch={false}>` to `/menu/products/[id]` carrying the 6A-4 Menu context (and the product's `categoryId`, as the Menu list's edit links do). Nothing calls `router.push`, so the document-level 6A-1 unsaved-change guard (`useUnsavedChangesGuard`) confirms every one of them. The current product is a button that only closes the panel.
- **The editor form is never submitted by the navigator.** Its inputs point at a non-existent form id (no form owner) and Enter in the search box is intercepted, so typing in it can never trigger the editor's Save.
- **Stale data.** The editor's own newest copy of the current product replaces its row, so a rename, Category move or availability saved in the editor shows at once.
- **Mobile.** Below 1024 px nothing is rendered (no button, no previous / next, no panel); the mobile focused editor is the previous one apart from a wrapper element around the Back-to-Menu link and the section cards' scroll margin.

## Results (all on the tested head)

| Check | Command | Result |
| --- | --- | --- |
| Web typecheck | `npm run typecheck:web` | exit 0 |
| ESLint, changed files | `npm exec --workspace=apps/web -- eslint <ProductNavigator.tsx, ProductEditor.tsx, product-navigator.ts, product.ts, product-navigator.spec.cjs>` | exit 0, no findings |
| Web unit and contract tests (menu, public menu, help) | `node --experimental-strip-types --test apps/web/src/lib/menu/*.test.mjs apps/web/src/lib/public-menu/*.test.mjs apps/web/src/lib/help/*.test.mjs` | 297 tests, 297 pass (includes the 12 new) |
| **Menu & Products browser suite, whole** | `bash apps/web/e2e/menu-m0/run.sh` | **575 passed, 0 failed** = **491 existing (all unchanged) + 84 new**, 14.4 min |
| **Staff Help Assistant (F2) browser suite** | `bash apps/web/e2e/help-f2/run.sh` | **71 passed, 0 failed** |
| **Guest Menu browser suite** | `bash apps/web/e2e/guest-menu-hotfix/run.sh` | **119 passed, 0 failed, 3 skipped** (the three screenshot-capture specs, which skip unless `GH_SHOT_DIR` / `GH_LABEL` are set) |
| Diff hygiene | `git diff --check 31b1b945..HEAD` | clean |
| Scope | `git diff --name-only 31b1b945..HEAD -- apps/api packages prisma package.json package-lock.json apps/web/package.json` | empty (no API, schema, dependency or package change) |

Guest suite note: its runner first failed to install its own Playwright copy (network timeout); it was re-run with that tools folder pointed at the Playwright 1.65.1 copy already installed for the other suites, and then passed as shown. The suite does not touch this PR's files; it was run because the Guest card is a neighbour of PR 1's layout fixes.

## What the 84 new browser cases assert (`product-navigator.spec.cjs`)

1. **Collapsed, desktop and edit mode only.** The Products button is in the existing header, `aria-expanded=false`, no panel; opening reads nothing (request count unchanged) and writes nothing; no navigator in create mode; absent at 1023 / 768 / 390 / 320 px in EN and AR (no overflow, Save still reachable); appears at 1024 px and disappears (closing an open panel) when the window narrows.
2. **Dimensions (1365 / 1440 / 1920 px, EN LTR and AR RTL).** Editor column 625 / 700 / 1116 px, Guest preview 380 px, header height 150 px (the value measured on `main` before this PR), `--product-header-h`, page height and horizontal overflow are identical closed, open and closed again; the panel is absolute, inside the header's width, at most 26 rem, below the header and inside the viewport; with 60 extra products and the page scrolled the panel scrolls its own list, the page does not scroll and its height does not change.
3. **Content.** Current Menu's products in Menu order (another Menu's products not listed); current product highlighted by `aria-current` **and** the text "Editing now"; hidden / sold out as text; Category filter options with counts; search by every word, any case, name or description; combined search + Category; empty results message with Clear (focus returns to the search box); a clean start on every open; Arabic diacritic / alef / taa-marbuta search, regex characters and a 5 000-character query (capped at 100) never break it; a rename saved in the editor is shown at once.
4. **Long names (1024 and 1365 px, EN and AR).** A 103-character Latin name, a 90-character unbroken token and a long Arabic name stay inside the panel (no row, label or list overflow, no page overflow); the full name is available as a tooltip.
5. **Navigation.** Rows and previous / next are links to `/menu/products/[id]` carrying exactly the Menu context (`menu`, `category`, `q`, `status`, `availability`) plus the product's `categoryId`; choosing a product opens it with the context intact, the panel collapsed again and the new product's Back to Menu link returning to the original context; **browser Back and Forward walk the history**; previous / next stay inside the Category, show "2/4", and are disabled at the ends with a descriptive label; a direct deep link opens with the navigator available; choosing the current product only closes the panel.
6. **Unsaved-change protection, every path.** With an unsaved edit: a row click, the previous button, the next button, Enter on a row (keyboard) and the Back to Menu link each raise exactly one confirm with the existing message; declined — nothing moves, the typed text and the "Unsaved changes" state stay, an open panel stays open; accepted — it navigates; **no write is ever sent**. With nothing unsaved there is no prompt on any path; a saved edit clears the guard; a save that is still running also asks; Enter in the navigator's search never Saves; opening, filtering and closing the navigator leaves an unsaved edit untouched.
7. **Loading, failed, deleted and late reads.** While the destination loads, the editor's own loading state shows and the navigator is absent, then back and collapsed; a failed catalogue read shows the editor's error with Retry (no navigator), Retry restores it; a product deleted meanwhile reaches the editor's not-found state with a way back; a catalogue answer that arrives after the user left the page never changes the page on screen; a slow route change keeps the panel open with an "Opening …" status, `aria-busy`, and the latest choice wins.
8. **Keyboard and focus.** The keyboard opens it and focus lands in the search box; ArrowDown enters the list at the current product; Arrow / Home / End move between rows (no wrap, ArrowUp from the first row returns to the search box); one roving Tab stop (search → Category → one row); Enter opens a product; Escape closes from the search box, a row or the Category filter and returns focus to the Products button; Escape never discards typed editor text; the close button, an outside press, Tab out (backwards and forwards) close it and a press on the button toggles it; the panel is a non-modal `dialog` with an accessible name and description, a polite status line and a labelled list.
9. **Arabic RTL / English LTR at 1365 / 1440 / 1920 px.** `dir=rtl`, Arabic strings from the shipped dictionary, the panel anchored 1 rem from the header's right edge (left edge in English), previous on the right with mirrored chevrons (and the reverse in English), Arabic search; the status line under a Latin name in the Arabic UI follows the name's direction (visible in the screenshots, not asserted).
10. **Section jumps.** At 1024 / 1365 / 1440 / 1920 px in EN and AR each of the six section pills puts the section 0.75 rem below the header and never under it (the last two sections may sit lower because the page ends); with an artificially taller header (190 px+, standing in for a header that wraps onto more lines) the target moves down with it; the in-page "Edit sizes" link lands below the header too.

The unit tests (`product-navigator.test.mjs`) cover the same rules without a browser: scope, ordering and name tie-breaks, the editor's own copy replacing the catalogue row, a saved Category move, missing catalogue, search, Category filter (never leaks another Menu), Arabic normalisation, regex-looking and very long input, previous / next at the ends and in a one-product Category.

## Screenshots (this head; EN LTR and AR RTL)

| Width | Open, English | Open, Arabic (RTL) | Closed, English | Closed, Arabic |
| --- | --- | --- | --- | --- |
| 1365 | ![](screenshots/open-en-1365.png) | ![](screenshots/open-ar-rtl-1365.png) | ![](screenshots/closed-en-1365.png) | ![](screenshots/closed-ar-rtl-1365.png) |
| 1440 | ![](screenshots/open-en-1440.png) | ![](screenshots/open-ar-rtl-1440.png) | ![](screenshots/closed-en-1440.png) | ![](screenshots/closed-ar-rtl-1440.png) |
| 1920 | ![](screenshots/open-en-1920.png) | ![](screenshots/open-ar-rtl-1920.png) | ![](screenshots/closed-en-1920.png) | ![](screenshots/closed-ar-rtl-1920.png) |

The open and closed shots of one width and language have the same editor column, the same Guest preview column and the same header (asserted to the pixel by the spec; compare them side by side). The overlay sits over the left part of the editor form in English and the right part in Arabic.

Other states: [empty results, 1440](screenshots/empty-results-en-1440.png) · [keyboard focus on the first row, 1440](screenshots/keyboard-focus-en-1440.png) · [long Latin / unbroken / Arabic names, 1365 EN](screenshots/long-names-en-1365.png) and [AR](screenshots/long-names-ar-rtl-1365.png) · [long catalogue with the page scrolled, 1365](screenshots/long-list-scrolled-page-en-1365.png) · [no navigator at 390 px EN](screenshots/mobile-390-en-no-navigator.png) and [AR](screenshots/mobile-390-ar-rtl-no-navigator.png) · [section jump below a tall header, 1365 EN](screenshots/section-jump-tall-header-en-1365.png) and [1440 AR](screenshots/section-jump-tall-header-ar-rtl-1440.png).

## Design notes and accepted limits

- **Scope of the list: the current product's Menu.** Switching to a product of another Menu goes through Back to Menu (the Suggestions section works the same way). Previous / next walk the product's own Category in Menu order and do not wrap. These are local choices inside DEC-079; changing them is a small follow-up.
- **The catalogue is as old as the page.** It was read when the editor opened (no extra read, as DEC-079 and the review require). A product added or deleted elsewhere after that is not reflected; opening a deleted one lands on the editor's existing not-found state with a way back (asserted). The product being edited is always current (merged from the editor's own state).
- **Browser Back / Forward is not guarded**, exactly as before this PR (the App Router has no supported way to veto a history traversal; documented in `use-unsaved-changes-guard.ts`). Everything the navigator adds is a link and is guarded.
- **Harness artefact worth knowing.** While a request to `/products` is held open by the stub, Chromium does not send a second identical request until it is answered, so "go Back to the same product while its catalogue read is stuck" cannot be simulated; the late-answer case is therefore tested by leaving for the Menu workspace (a different URL).
- **Not verified:** physical device, Windows classic scrollbars (about 15–17 px narrower; the dimension assertions use the overlay-scrollbar numbers of the review), real page zoom, screen readers (focus order, names and live regions are asserted in the DOM, not heard), Safari / Firefox, a production `next build` (CI covers it), real Backend behaviour (stub API only), and **Node 24** (the evidence run used Node 26.7.0 because it is the only Node on the machine; CI uses Node 24).
- No usability test was run; the click-count benefit in the design review is a scripted prototype count, not user data.
- Merge review additionally noted the 240px overlay minimum height needs short-desktop viewport/zoom validation. This is a tracked, non-blocking follow-up, not a claim of verification.
