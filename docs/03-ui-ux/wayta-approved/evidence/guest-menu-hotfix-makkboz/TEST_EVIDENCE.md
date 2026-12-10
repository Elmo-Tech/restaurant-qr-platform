# Guest Menu hotfix — product pricing, product sheet layout, Makkboz full-card (test evidence)

Scope: one focused Draft PR for the three defects in the customer's Makkboz video (`WhatsApp Video 2026-12-10 at 13.30.16.mp4`, Arabic, desktop 1894 x 918): "Chicken Cordon Bleu" EGP 260, add-ons +25 / +60 / +60 / +80, `maximumSelections = 4`. Frontend + tests + docs only. **No API, schema, dependency or pricing-rule change.** Not merged, not deployed. Phase 6B stays paused; D7, F3, F4 and Loyalty untouched.

Base: `origin/main` `46a8847aa333a6e8801315d0a39643603cc2e180` (the 6A-10 PR 2 merge). Environment: Node v26.7.0 (the only Node on the machine that produced this; the engine is `>=24 <25`, CI uses 24), Playwright 1.65.1 with Chromium headless shell 1255 on macOS, real Next.js dev server (webpack) against the in-process stub API. The stub is evidence about the UI only; Backend arithmetic is pinned by the API spec below.

## Root causes (measured, not assumed)

1. **No price in the sheet.** `ProductSheet.tsx` computed the footer total only when `product.itemPromotion === undefined` (`usesPromotions` false, the pre-unified legacy menu). The Backend always sends `itemPromotion` (null or an object), so `legacyDisplayTotal` was always `null` and the footer never showed a number — selecting add-ons changed nothing visible. (The Backend quote was always correct.)
2. **Blank band under the footer.** The add-ons are native checkboxes hidden with Tailwind `sr-only` (`position: absolute`, no offsets) inside `<label>`s that were not positioned. The input's containing block was therefore the full-screen overlay wrapper, *outside* both the scrolling body and the dialog panel: it sat at its static position in unscrolled content coordinates (measured `input.top = 1191 px` in an 844 px viewport) and did not scroll with the body. When the last option is clicked the browser focuses that input and scrolls the nearest scroll container that can reveal it, which is the dialog panel itself (`overflow: hidden` is still a programmatic scroll container): `panel.scrollTop` became **104 px**, the header slid away, and a 104 px blank band opened under the footer (80–366 px across the matrix). The selection limit is incidental: any deep option does it; at the limit the other options become `disabled`, which is why it looked tied to `maximumSelections`. Diagnostic variants on the baseline: `label{position:relative}` → panel scroll 0; `overflow: clip` on the panel → panel scroll 0; changing nothing → 104.
3. **Card hit area.** The Makkboz card's only openers were the title text button and the "+" (and an `aria-hidden`, `tabindex=-1` photo button): blank areas, description and price were inert.

## What changed

| File | Change |
| --- | --- |
| `apps/web/src/lib/public-menu/configured-subtotal.ts` (new) | `configuredSubtotal(unitPrice, groups, selectedByGroup, quantity)`: exact BigInt minor units (the existing `money.ts` helpers), over the size-effective groups from `modifierGroupsForSize`, so size-specific add-on prices apply and add-ons hidden by a size count for nothing. Display only. |
| `.../ProductSheet.tsx` | Shows the configured subtotal live in **both** pricing modes. Unified promotions: starts from the **list** price (`price.original`, size-aware) and is captioned "Your choices before promotions and fees. The payable total is confirmed in your cart." (`aria-describedby` on the CTA). Legacy mode keeps `price.current` and no caption, as before. Option and size `<label>`s become `relative` (root cause 2). |
| `.../components/guest/Sheet.tsx` | Panel clips with `overflow-clip` instead of `overflow-hidden`: the panel can no longer be scrolled programmatically, which also protects the other users of the shared Sheet (the Offer sheet and checkout use the same hidden-input pattern). |
| `.../makkboz/MakkbozCard.tsx`, `makkboz-approved.css` | The title button stays the **single** opener; its `::after` stretches over the card (`position: absolute; inset: 0; z-index: 1`). Favourite (already z-index 2), "+" and stepper sit above it; tags and ornaments are `pointer-events: none`; the card shows `cursor: pointer` and a card-wide focus ring while the opener has keyboard focus. The redundant `aria-hidden` photo `<button>` becomes a `<span>`. Sold-out and browse-only cards render no opener, so nothing is clickable. Other templates are untouched. |
| `apps/web/src/lib/public-menu/copy.ts` | One string, `configuredSubtotalNote`, English and Arabic. |
| `apps/web/src/lib/public-menu/configured-subtotal.test.mjs` (new) | 4 unit tests (the 485 case, exact minor units, size-specific add-ons, unknown ids). |
| `apps/api/src/public/public-orders-configured-pricing.spec.ts` (new) | 11 Backend tests, no Backend code changed (below). |
| `apps/web/e2e/guest-menu-hotfix/*` | Stub: `+video`, `+photos`, `+promo`, `+browse`, photo and quote routes. New specs: `product-sheet.spec.cjs` (23), `makkboz-card.spec.cjs` (16), `product-sheet-screenshots.spec.cjs` (capture only). README updated. |
| `.github/workflows/wayta-feature-regression.yml` | Registers the two web unit tests and the API spec. |

## Backend verification (the quote, the APP order, the WhatsApp order)

`apps/api/src/public/public-orders-configured-pricing.spec.ts`, against `priceCart`, which the cart quote, the APP order and the WhatsApp dry run all share:

- Quote: **485.00** at quantity 1 (`unitPrice` 260.00, four modifier rows 25/60/60/80, `lineTotal` 485.00, `discountAmount` 0.00); 970 / 1455 / 48015 at quantity 2 / 3 / 99; 405 with three picks, 260 with none.
- Client prices are never trusted: extra `total`, `subtotal`, `unitPrice`, `lineTotal`, `price`, `priceAdjustment`, `expectedTotal` fields on the request and the line change nothing (485.00).
- A fifth add-on (limit 4) refuses the whole cart (`itemsUnavailable`).
- Promotion-aware: a CATEGORY 10% promotion discounts the 260 base only, never the paid add-ons: 485 − 26 = **459.00**, `promotionDiscount` 26.00 (the web fixture quote uses the same numbers).
- Size-specific add-ons: Large 320 + 40 + 60 + 60 = 480; Small (200 + 10 + 80) x 2 = 580; an add-on switched off for the chosen size is refused.
- APP order: `unitPrice` snapshot 260.00 (not inflated), modifier snapshots 25/60/60/80, `lineTotal`, subtotal and total 485.00, discount 0.00; a client that expected 260 gets `priceChanged` with total 485.00 and nothing is created.
- WhatsApp dry run: the quote total is 485.00, nothing is created, the message lists every add-on and contains neither 710 nor 970 (a double count).

## Reproduction before the fix

The new specs were run against an unmodified checkout of the base commit (with only the stub / helpers / new specs copied in): **38 of 39 fail** (the 39th, "browse-only menu: nothing opens", correctly passes — that behaviour is preserved). All 16 layout cases fail on `the dialog panel itself scrolled` (panel scroll 80 / 104 / 186 / 323 / 366 px); the video-case, size, promotion and edit cases fail because the sheet has no configured subtotal; every full-card case fails because a blank-area click opens nothing. The same files pass on the fixed head. Screenshots and a short recording are in `screenshots/` and `video/` here (`before-*` = base, `after-*` = fixed head, same fixture, same script):

| | Before | After |
| --- | --- | --- |
| Desktop 1894 x 918, AR, light, final option selected | ![](screenshots/before-desktop-ar-light-3-limit-reached.png) | ![](screenshots/after-desktop-ar-light-3-limit-reached.png) |
| Desktop 1280 x 800, EN, dark | ![](screenshots/before-desktop-en-dark-3-limit-reached.png) | ![](screenshots/after-desktop-en-dark-3-limit-reached.png) |
| Phone 390 x 844, AR, light | ![](screenshots/before-mobile-ar-light-3-limit-reached.png) | ![](screenshots/after-mobile-ar-light-3-limit-reached.png) |
| Phone 390 x 844, EN, dark | ![](screenshots/before-mobile-en-dark-3-limit-reached.png) | ![](screenshots/after-mobile-en-dark-3-limit-reached.png) |
| Makkboz card, keyboard focus | ![](screenshots/before-card-cards-keyboard-focus.png) | ![](screenshots/after-card-cards-keyboard-focus.png) |
| Makkboz list row, keyboard focus | ![](screenshots/before-card-list-keyboard-focus.png) | ![](screenshots/after-card-list-keyboard-focus.png) |

Recording of the video scenario (open, three picks, last option): [before](video/before-desktop-ar-light.webm), [after](video/after-desktop-ar-light.webm).

## Results (tested head: see the PR; run on the fixed working tree before the commit)

| Check | Command | Result |
| --- | --- | --- |
| Web typecheck | `npm run typecheck --workspace=apps/web` | exit 0 |
| API typecheck | `npm run typecheck:api` | exit 0 |
| ESLint, changed web files | `eslint` on `ProductSheet.tsx`, `MakkbozCard.tsx`, `Sheet.tsx`, `configured-subtotal.ts`, `copy.ts`, `e2e/guest-menu-hotfix/*.cjs` | 0 errors, 0 warnings |
| Web unit / contract tests | `node --test apps/web/src/lib/public-menu/*.test.mjs apps/web/src/lib/orders/*.test.mjs` | 188 tests, 188 pass (includes the 4 new) |
| **Pricing and promotion API units** | `npx jest src/public` (apps/api) | 18 suites, **419 tests pass** (includes the 11 new) |
| Promotion / menu / offer API units | `npx jest src/promotions src/menu src/offers` | 44 suites, **788 tests pass** |
| **Full Guest Menu browser suite** | `bash apps/web/e2e/guest-menu-hotfix/run.sh` (`GH_CHROMIUM_EXECUTABLE` set) | **158 passed, 0 failed, 8 skipped** (the skipped are the screenshot-only specs that need `GH_SHOT_DIR`); includes the 39 new cases: 23 `product-sheet` + 16 `makkboz-card`; the earlier cases (quantity states, contacts, cart) all still pass |
| **Menu & Products M0 regression suite** | `bash apps/web/e2e/menu-m0/run.sh` | **575 passed, 0 failed** (the Staff Product editor embeds the shared `ProductSheet` as its Guest preview) |

The API unit suites needed `apps/api/node_modules` and a generated Prisma client, which the shared checkout provided through a local symlink (not committed). Not run: the PostgreSQL integration / HTTP E2E suites (no database available here) and GitHub CI (it runs on the PR head).

## Known limits

- Browser evidence is against the stub API and Chromium only (no Safari / Firefox / WebKit, no physical device, no screen reader). Classic scrollbars are forced with `::-webkit-scrollbar` (15 px) and `--hide-scrollbars` removed; a real Windows / Linux desktop was not used. Safari does not focus a button on click, so after a pointer-opened sheet focus returns to the page rather than the card there (unchanged behaviour of the shared dialog hook).
- The Guest hotfix browser suite is not in GitHub CI (it needs an env-free tree and a local browser); the new unit test and API spec are.
- The same hidden-input pattern exists in the Offer sheet and checkout. The shared `Sheet` clip stops the panel jump there, but their labels were not made `relative` (out of scope); keyboard scrolling to a far option in those two was not changed or tested.
- Node 26 was used locally, not the engine's Node 24.
