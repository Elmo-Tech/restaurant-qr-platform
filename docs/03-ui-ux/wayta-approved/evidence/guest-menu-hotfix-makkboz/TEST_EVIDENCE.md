# Guest Menu hotfix — product pricing, product sheet layout, Makkboz full-card (test evidence)

Scope: one focused Draft PR for the three defects in the customer's Makkboz video (`WhatsApp Video 2026-12-10 at 13.30.16.mp4`, Arabic, desktop 1894 x 918): "Chicken Cordon Bleu" EGP 260, add-ons +25 / +60 / +60 / +80, `maximumSelections = 4`. Frontend + tests + docs only. **No API, schema, dependency or pricing-rule change.** Not merged, not deployed. Phase 6B stays paused; D7, F3, F4 and Loyalty untouched.

Base: `origin/main` `46a8847aa333a6e8801315d0a39643603cc2e180` (the 6A-10 PR 2 merge). Environment: the stabilization runs below used **Node v24.23.0** (the engine range; the first pass of this PR used Node 26.7.0), CI uses 24, Playwright 1.65.1 with Chromium headless shell 1255 on macOS, real Next.js dev server (webpack) against the in-process stub API. The stub is evidence about the UI only; Backend arithmetic is pinned by the API spec below.

## Root causes (measured, not assumed)

1. **No price in the sheet.** `ProductSheet.tsx` computed the footer total only when `product.itemPromotion === undefined` (`usesPromotions` false, the pre-unified legacy menu). The Backend always sends `itemPromotion` (null or an object), so `legacyDisplayTotal` was always `null` and the footer never showed a number — selecting add-ons changed nothing visible. (The Backend quote was always correct.)
2. **Blank band under the footer.** The add-ons are native checkboxes hidden with Tailwind `sr-only` (`position: absolute`, no offsets) inside `<label>`s that were not positioned. The input's containing block was therefore the full-screen overlay wrapper, *outside* both the scrolling body and the dialog panel: it sat at its static position in unscrolled content coordinates (measured `input.top = 1191 px` in an 844 px viewport) and did not scroll with the body. When the last option is clicked the browser focuses that input and scrolls the nearest scroll container that can reveal it, which is the dialog panel itself (`overflow: hidden` is still a programmatic scroll container): `panel.scrollTop` became **104 px**, the header slid away, and a 104 px blank band opened under the footer (80–366 px across the matrix). The selection limit is incidental: any deep option does it; at the limit the other options become `disabled`, which is why it looked tied to `maximumSelections`. Diagnostic variants on the baseline: `label{position:relative}` → panel scroll 0; `overflow: clip` on the panel → panel scroll 0; changing nothing → 104. The final fix uses the first (the root cause), not the second.
3. **Card hit area.** The Makkboz card's only openers were the title text button and the "+" (and an `aria-hidden`, `tabindex=-1` photo button): blank areas, description and price were inert.

## What changed

| File | Change |
| --- | --- |
| `apps/web/src/lib/public-menu/configured-subtotal.ts` (new) | `configuredSubtotal(unitPrice, groups, selectedByGroup, quantity)`: exact BigInt minor units (the existing `money.ts` helpers), over the size-effective groups from `modifierGroupsForSize`, so size-specific add-on prices apply and add-ons hidden by a size count for nothing. Display only. |
| `.../ProductSheet.tsx` | Shows the configured subtotal live in **both** pricing modes. Unified promotions: starts from the **list** price (`price.original`, size-aware) and is captioned "Your choices before promotions and fees. The payable total is confirmed in your cart." (`aria-describedby` on the CTA). Legacy mode keeps `price.current` and no caption, as before. Option and size `<label>`s become `relative` (root cause 2). |
| `.../components/guest/Sheet.tsx` | **Unchanged** (final-stabilization review: the first pass of this PR switched the shared panel to `overflow: clip`; that is reverted, the file is byte-identical to `main`). The fix is the positioned labels, below, so the shared overflow behaviour of the Offer sheet, Cart and Checkout drawer is untouched. |
| `.../OfferSheet.tsx`, `.../CheckoutSections.tsx` | The SINGLE-slot option labels and the Checkout `RadioCard` labels (pickup Branch, delivery Area) become `relative`, the same root-cause fix as the Product sheet (they hide a native radio with `sr-only` too). |
| `ProductSheet.tsx`, `OfferSheet.tsx`, `CheckoutSections.tsx` (hidden inputs) | `scroll-my-8` on each `sr-only` input. Measured: at a 320 x 568 phone the focused last row was 22 px (Product) / 1.5 px (Offer) cut off by the footer, because the browser only scrolls the 1 px input into view; the margin brings the whole row (and its ring) in. |
| `apps/web/src/lib/public-menu/hidden-input-label.contract.test.mjs` (new) | Static guard: every label wrapping a `peer sr-only` input under `app/q/[publicCode]` is `relative` and the input has a scroll margin (3 tests, run in CI; verified to fail when a `relative` is removed). |
| `.../makkboz/MakkbozCard.tsx`, `makkboz-approved.css` | The title button stays the **single** opener; its `::after` stretches over the card (`position: absolute; inset: 0; z-index: 1`). Favourite (already z-index 2), "+" and stepper sit above it; tags and ornaments are `pointer-events: none`; the card shows `cursor: pointer` and a card-wide focus ring while the opener has keyboard focus. The redundant `aria-hidden` photo `<button>` becomes a `<span>`. Sold-out and browse-only cards render no opener, so nothing is clickable. Other templates are untouched. |
| `apps/web/src/lib/public-menu/copy.ts` | One string, `configuredSubtotalNote`, English and Arabic. |
| `apps/web/src/lib/public-menu/configured-subtotal.test.mjs` (new) | 4 unit tests (the 485 case, exact minor units, size-specific add-ons, unknown ids). |
| `apps/api/src/public/public-orders-configured-pricing.spec.ts` (new) | 11 Backend tests, no Backend code changed (below). |
| `apps/web/e2e/guest-menu-hotfix/*` | Stub: `+video`, `+photos`, `+promo`, `+browse`, photo and quote routes; for the stabilization `+offers`, `+branches`, `+delivery` and quotes for Offer lines / delivery zones (the fixture quote also echoes the preflight headers, since a credentialed request does not accept `*`). New specs: `product-sheet.spec.cjs` (23), `makkboz-card.spec.cjs` (16), `overlay-controls.spec.cjs` (26: deep Offer, Checkout and Product controls by keyboard and pointer, footer anchoring, focus visibility), `product-sheet-screenshots.spec.cjs` (capture only). `helpers.cjs` waits for the tapped control to hydrate before the first tap. README updated. |
| `.github/workflows/wayta-feature-regression.yml` | Registers the web unit tests and the API spec, the new contract test, and the **`guest-menu-browser`** job: Node 24, the existing isolated harness (`run.sh`, own Playwright 1.65.1 in `.tmp/guest-hotfix`, Chromium shell `--with-deps`). |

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

## Final stabilization (review of the first pass)

Review asks: prefer the root-cause fix; do not change the shared Sheet overflow unless necessary; deep Offer / Checkout regressions; Guest Menu browser regressions in CI on Node 24; final-head CI.

- **Root cause confirmed sufficient.** With the shared `Sheet` back to `overflow: hidden` (identical to `main`) and every label around a hidden input `relative`, no overlay panel scrolls: 0 of 26 new + 23 existing product-sheet cases move the panel. With the `relative` classes removed again (Sheet unchanged), the same specs fail **46 of 49** (44 on `the dialog panel itself scrolled`, 2 on `blank band below the footer`; 48 also trip the positioned-label guard), on the Product sheet, the Offer sheet and both Checkout radio lists — so the new tests do detect the defect in the Offer and Checkout overlays, which the first pass had not covered. `overflow: clip` is therefore **not needed** anywhere and is not used; the Offer sheet and Cart / Checkout scrolling is unchanged by construction (no shared code touched).
- **Deep controls by real keyboard** (`overlay-controls.spec.cjs`, Tab / ArrowDown / Enter / Space plus a pointer case per overlay; 390, 320 and 1280 px, AR RTL and EN LTR, classic 15 px scrollbars): the 12th Offer radio and the last Offer stepper (offer 315.00 = 300 + the +15 main); pickup Branch radios (4) and delivery Area radios (9) in the Checkout details step (quote total 170.00 = Margherita 120 + 50 zone fee, **read from the fixture quote**, never computed in the browser); the 10th Product add-on. Each asserts: the dialog panel never scrolls, the footer stays on the panel's bottom edge, the page behind does not move, the body (not the panel) carries the scroll, the focused row is fully visible inside the body and draws its 2 px focus ring, and the label is `position: relative`.
- Preserved: the 485 / 970 configured subtotals (product-sheet specs, unchanged and green), Backend-authoritative quotes (the fixture ignores client prices; API spec unchanged), independent card controls (makkboz-card specs), all designs (no CSS or markup outside the label / input classes changed).
- **CI.** The Guest Menu browser suite is registered as `guest-menu-browser` in `wayta-feature-regression.yml` (Node 24, existing isolated harness). Registering it exposed a pre-existing race: the server HTML shows controls before React attaches handlers, so the one-shot first tap of `makkboz-badge` / list `makkboz-card` specs was lost on a cold Node 24 run (13 failures on the first Node 24 pass, not seen on Node 26). The helpers now wait for the control they tap to hydrate; the full suite then passed.

## Results (final stabilization, Node v24.23.0 locally)

| Check | Command | Result |
| --- | --- | --- |
| Web typecheck | `tsc --noEmit -p apps/web` | exit 0 |
| ESLint | `eslint` on `OfferSheet.tsx`, `CheckoutSections.tsx`, `ProductSheet.tsx`, `e2e/guest-menu-hotfix`, the new contract test | 0 errors, 0 warnings |
| Web unit / contract tests | `node --experimental-strip-types --test apps/web/src/lib/public-menu/*.test.mjs apps/web/src/lib/orders/*.test.mjs` | 191 tests, 191 pass (includes `hidden-input-label.contract` 3, `configured-subtotal` 4) |
| **Full Guest Menu browser suite** | `bash apps/web/e2e/guest-menu-hotfix/run.sh` on Node 24 | **184 passed, 0 failed, 8 skipped** (screenshot-only specs) |
| `git diff --check` | | clean |

GitHub CI on the final head is recorded in the PR (see its checks); the Menu & Products M0 suite, the API unit suites and the PostgreSQL suites were not re-run locally for this pass (no API code changed; the M0 suite runs in CI as `menu-products-browser`). First-pass results (Node 26, before the stabilization), kept for the record: Guest browser suite 158 passed; M0 suite 575 passed; API `src/public` 419 and `src/promotions src/menu src/offers` 788 passed.

## Known limits

- Browser evidence is against the stub API and Chromium only (no Safari / Firefox / WebKit, no physical device, no screen reader). Classic scrollbars are forced with `::-webkit-scrollbar` (15 px) and `--hide-scrollbars` removed; a real Windows / Linux desktop was not used. Safari does not focus a button on click, so after a pointer-opened sheet focus returns to the page rather than the card there (unchanged behaviour of the shared dialog hook).
- Keyboard focus visibility is asserted from computed outline and geometry, not with a screen reader or a high-contrast mode.
- The fixture quote proves the UI shows the quote it receives; the Backend arithmetic stays pinned by `apps/api/src/public/public-orders-configured-pricing.spec.ts`.
