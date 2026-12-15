# Phase 6 — Menu & Products: audit and implementation plan

Status (2026-12-15): **Phase 6A complete; do not reopen. Phase 6B-0 contract approved; 6B-1 authorized after #145 merges.** The [Product Creation Contract Review](PHASE_6B_PRODUCT_CREATION_CONTRACT.md) supersedes this original audit's 6B recommendations, PR sequence and approval requests. See the [Development handoff](../00-product/DEVELOPMENT_HANDOFF.md) for verified releases and paused tracks. Only documentation PR #145 merge after exact-head CI and the separate 6B-1 Draft PR are authorized; no later slice, implementation merge, migration execution or production deployment.

Basis: `main` at `92444f031acb6ff49adbd0cf89bbf62bc9889370` (Phase 5 merged). Source of truth for intent: `docs/03-ui-ux/wayta-approved/MENU_PRODUCTS_APPROVED_UX.md` and the Phase 6A / 6B paragraphs of `WAYTA_RESTAURANT_UX_MASTER_PLAN.md`.

Method: three read-only code audits (staff Web workspace; backend Product contract; Menu Import + Smart Image Matching), each citing `path:line`. I re-verified the claims the plan leans on (marked **verified** below). The investigators' own "not read" lists are preserved in section 8. Nothing was changed in application code. One baseline was run: the five product / modifier unit suites below pass locally.

Tags: **[FE]** frontend-only (no API, schema or dependency change). **[XL]** cross-layer (API contract and/or data), needs explicit review.

## Implementation status (6A evidence as recorded on 2026-12-09; 6B updated 2026-12-15)

Deployment and pending-decision labels in the 6A history are snapshots at those checkpoints. The handoff records later deployments; D7 is now settled (`ACTIVE`).

| Step | State | Evidence |
| --- | --- | --- |
| 6A-0 – 6A-2 | Merged | Earlier PRs |
| **6A-3 Daily operations strip** | **Merged, not deployed.** PR #123, merge commit `32d64930ceec9d079d1650add524cec92c67b439` (parents: `1693be4f…` and the approved head `59c1a2b0bcabb6bdbdab3064ae28ac4fc3be6f36`), merged with a merge commit and an exact-head guard. The final review approved that head with 15 of 15 CI checks and 279 of 279 menu-m0 browser tests (read from GitHub); the newly triggered Strix review then also passed (16 checks passed, CodeRabbit skipped). Accepted at review: the documented limitations (counts describe the loaded scope only; a chip replaces the search and the other filter) and one isolated, non-reproducible test timeout in `states.spec.cjs` that passed on rerun. | PR #123, `apps/web/e2e/menu-m0/README.md` |
| **6A-4 Menu context in the URL** | **Merged, not deployed.** PR #124, merge commit `9c6f2569a9dc4049ad4bdb41802bbb8e5ecd0b31`. Contract and evidence: `docs/03-ui-ux/wayta-approved/evidence/menu-6a-4/CONTEXT_URL_CONTRACT.md`. Deviation from the wording below: the context is read on the client (`useSearchParams`) rather than on the server page, so the browser's Back button restores the context the page mirrored into the URL (rationale in the contract). | PR #124 |
| **6A-5 Pricing clarity and mobile editor ergonomics** | **Merged, not deployed.** PR #127, merge commit `87885871e88317e8ec6d6db998dd704d732da5b3`. | PR #127 |
| **6A-6 First-use guidance and secondary actions** | **Merged, not deployed.** PR #128, merge commit `9092097ed39677170e87753d3296b683dc10ed2c` (parents: `87885871…` and the approved head `9dd22720…`). Frontend only: contextual empty states for first Menu → first Category → first Product, Add Product kept visible with actionable guidance while no Category exists, and "Start fresh" moved into a secondary "Manage" menu with its confirmation, permissions and request body unchanged. | PR #128 |
| **6A-7 Reorder safety and list performance** | **Merged, not deployed.** PR #129, merge commit `bc743549b396fba6db1e66f57ed59d9ffbfcf4f4` (parents: `9092097e…` and `f21d57d5bc253e88fb031a2267ef8e82420174c9`). Frontend only: one reorder write per list at a time (a synchronous lock; a move made during a write is queued and sent after it; a write whose list the User has left is never applied), `ORDER_MISMATCH` with its own localized message and an authoritative reload, and the Restaurant's Product catalogue read once per workspace visit instead of on every change of the Category list. The editor's single-Product read is deferred to D8 (see section 4, 6A-7). | PR #129 |
| **6A-8 Import review and image-flow recovery** | **Merged, not deployed.** PR #131, merge commit `d5b10bf43887144a85d80ec480e8384c363ee8a8` (parents: `d02e3799e0918b58c38707fa8e88a7dde59e69e7` and the approved head `c8ae084fa2115656a150526d368031c37a210f59`). Frontend only: approval recovery settled from the job's own status, `FOOD_IMAGE_CHANGED` localized and a failed edit-mode image assignment that keeps the choice and retries only the image, bounded non-overlapping import polling with back-off, and a usable mobile review footer with 44 px targets. D7 stays pending (the review's default status remains `ACTIVE`). Details in section 4, 6A-8. | PR #131 |
| **6A-9 Documentation drift** | Merged via #135 (`657ecbca4a8a4b1c590b6a22f7ec1b3993230f7b`). | Smart Image Matching handoff, MENU_SPEC sections 8/9, owner-approved image amendments |
| **6A-10 Product navigator (was: desktop split editor)** | **Decided 2026-12-09 (DEC-079): D9 revised to Approach B, optional collapsed-by-default Product Navigator, overlay-only; no persistent split, no pinned navigation.** **PR 1** ([#136](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/136), **merged 2026-12-09**, merge commit `31b1b9453934aa99fac4da5505d2feffca7f0b27`: evidence, DEC-079, handoff, three layout fixes — sticky header over the sticky Guest preview, cut-off preview size names, Help launcher over the preview end; no navigator; evidence in `docs/03-ui-ux/wayta-approved/evidence/menu-6a-10-pr1/`). **PR 2** (the navigator and the measured section-jump offset): **Merged [#137](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/137) on 2026-12-09 (`46a8847aa333a6e8801315d0a39643603cc2e180`); reviewed head `1b48d0409e1805b3bf335e77f53af1c01f8b2da8`, 15/15 CI, 575/575 Menu and 71/71 Help browser verified on Node 24. Phase 6A closed. Production not verified**; evidence in `docs/03-ui-ux/wayta-approved/evidence/menu-6a-10-pr2/`. | Section 4 below, [REVIEW.md](../03-ui-ux/wayta-approved/evidence/menu-6a-10-design-review/REVIEW.md) |
| 6B-0 | A–D and 6B-1 approved 2026-12-15; #145 must merge before implementation. | [Decision table and delivery gates](PHASE_6B_PRODUCT_CREATION_CONTRACT.md) |

## 1. Summary

- The Menu & Products area is feature-rich and largely correct: multi-menu, primary menu, categories, products, sizes, add-ons with presets, suggestions, translations, discounts, image upload, Menu Import with review, and the freshly merged shared-image matching lifecycle. Permissions are consistent between UI and API.
- The gap against the approved UX is mostly **experience and safety of the editing flow**, not missing capabilities: a long single-form create that publishes immediately, a save that can overwrite concurrent changes, no unsaved-change guard, a context-losing return from the editor, no split editor, thin first-use and read-only states, undersized touch targets, and **no test coverage of the list or editor** (web or CI).
- The approved **Create → Complete → Review → Activate** flow is **not implementable as frontend work alone**: the API requires the client to choose `status` on create, has no readiness validation, no activate action, no idempotency and no concurrency control (all **verified**). That is Phase 6B and needs the contract review in section 5.
- A major planning input: **the core Product / Variant / Import API tests are not wired into any CI workflow by name** (section 6). Any 6B backend change would currently ship without CI protection unless that is fixed first.

## 2. Already built — do not rebuild in Phase 6

| Area | What exists (evidence) |
| --- | --- |
| Menu structure | Multiple menus, Primary vs Active shown as separate badges, Set-primary, menu and category create / edit / move / reorder (`menu/MenuContextBar.tsx:402-418`, `menu/CategoryNavigation.tsx`) |
| Product basics | Create, edit, availability endpoint and switch, reorder, image upload / remove, per-locale translations, discount, featured, customer notes (`menu/products/ProductEditor.tsx`, `lib/menu/api.ts:199-420`) |
| Sizes and add-ons | Per-variant CRUD, base price synced to the cheapest active size, add-on groups, preset application with `sourcePresetId` duplicate protection in UI and DB (`VariantsSection.tsx`, `ModifiersSection.tsx:252-253,419-421`, `schema.prisma:1851`, migration `20261127090000`) |
| Suggestions | Per-product rules, six-rule cap, self-exclusion, own dirty state and Save (`SuggestionsSection.tsx:19,83,88`) |
| Permission model | `menu.view` for reads, `menu.manage` + all-branches for writes, matching on UI and API (`lib/menu/capabilities.ts`, `products.controller.ts:159-192`) |
| Menu Import | Upload → background extraction → draft → review → atomic approve / discard; `MENU_IMPORT` + permission + all-branches gating; resume of unfinished jobs; stuck-job timeout; one-running-import rule; per-edit draft persistence with serialization; duplicate-approve protection (`menu-import.service.ts:248-329,372-385,901-1117`, `import/MenuImportWorkspace.tsx`, `import/ImportReview.tsx`) |
| Smart Image Matching (PR #111) | Deterministic matcher, explicit staged choice in product / category editors and import review, shared-image safety (DB guard trigger, serialized assign, no unlink of shared files, conflict mapping), partial-success handling without duplicate create (`food-image-matcher.ts`, `food-image-matching.service.ts`, `food-image-api.ts`, `use-image-suggestions.ts`, `ImageField.tsx:86-147`, migration `20261201130000`) |
| Partial create recovery (web) | Create → translations → image → sizes, then redirect to the persisted edit route with `translationError` / `imageError` / `sizeError` banners; no duplicate create from those steps (`ProductEditor.tsx:535-650`) |

Phase 6 must extend, not replace, these. In particular it must not re-implement matching, import, or the shared-image lifecycle, and 6B must not change the guest-visibility rules.

## 3. Audit findings

### 3.1 Against the approved flows

| Approved flow | State today | Gap |
| --- | --- | --- |
| Flow 1 find / edit | List + full-page editor | Editor is full-page at every width (no split), loads the whole restaurant to find one product (`ProductEditor.tsx:297-311`), return context loses search / filters / All view (`ProductList.tsx:226`, `ProductEditor.tsx:490-492`) [FE] |
| Flow 2 guided create | One long form, "Create & Continue" | Not guided; **new product defaults to `ACTIVE` and price `0.00` and is guest-visible immediately** (`ProductEditor.tsx:94-96,539-540`, **verified**); no readiness, no Activate [XL for the policy] |
| Flow 3 sold-out | One-tap switch, confirmed state, separate from INACTIVE | Switch is globally disabled while any request is pending; view-only members see a disabled switch; no "Sold out temporarily" / "Hidden from guest menu" wording in the list [FE] |
| Flow 4 price | Inside the editor | For size-priced items a **disabled base-price field** is shown (`ProductEditor.tsx:966-970`), which the approved record rejects [FE] |
| Flow 5 menu / category | Inline in the daily view | Fine functionally; "Start fresh" is always prominent in the daily view (`MenuWorkspace.tsx:493`) [FE] |
| Concept D daily operations | Absent | No contextual sold-out / inactive strip [FE] |
| First use | Absent | No first menu → category → product sequence; Add Product hidden with no category (`ProductList.tsx:243`) [FE] |

### 3.2 Findings by area (priority: P1 data-safety / correctness, P2 clarity / UX, P3 polish)

**Product and category management**
- P3 No delete / archive for Menu, Category or Product (INACTIVE and "Start fresh" only); the approved record says do not add hard deletes — no change proposed.
- P3 No Branch-level product state: `BranchProductOverride` is spec-only (`MENU_SPEC.md:933-972`), not in `schema.prisma` (**verified**). See section 7.

**Search, filtering, ordering, availability**
- P2 Search and filters are client-side only over the loaded list; the API list query has only `categoryId` (`list-products-query.dto.ts:12-16`). Adequate until the list is large.
- P2 Reorder is disabled in All view / when filtering; hint exists only for the filtering case (`ProductList.tsx:161,309-311`). Overlapping reorders send overlapping `PUT`s and `ORDER_MISMATCH` has no specific handling (`MenuWorkspace.tsx:400-419`).
- P2 At 50+ products the full list renders and product counts refetch **every product** on every category change (`MenuWorkspace.tsx:359-376`). Measure before optimizing.

**Product creation and editing**
- **P1** Save resends the full payload (status, price, order, flags, discount) and compares a stale `form.availability` with the fresh server value, so saving an unrelated field can **revert a concurrent sold-out toggle** (`ProductEditor.tsx:655-676`, **verified**). The API has no version precondition, so last writer wins (**verified**: no `If-Match` / `expectedUpdatedAt` under `src/menu`).
- **P1** No unsaved-changes indicator or navigation guard, and a mixed save model (sizes and add-ons save immediately, other fields wait for the header Save) that users cannot see.
- P2 Validation is a single top alert with no per-field errors or focus-to-first-invalid.
- P2 Create-retry after an uncertain `createProduct` failure resubmits the same form and can create a duplicate (`ProductEditor.tsx:710-725`); the API has no uniqueness or idempotency for products (**verified**).

**Sizes, prices, modifiers, required fields**
- API money is decimal-safe; `"0"` is a valid price (`money-decimal.ts:21`); whether a free item may be active is a **policy decision** (D3).
- Per-size writes are separate calls; a failed size `break`s the loop so later sizes are never attempted (`ProductEditor.tsx:615-616`) — recoverable on the edit route.
- Add-on preset duplicate protection is solid; uncertain-failure retry has no refetch (`ModifiersSection.tsx:414-426`).

**Images, Smart Image Matching, Menu Import** (frontend-only gaps; the backend flows are complete)
- P2 `ImportReview.fail` ignores `menuImportErrorKey`, so permission / feature / demo changes mid-review show generic text (`ImportReview.tsx:72-78`).
- **P1** After a failed or uncertain approve, `reload()` can overwrite the error with `IMPORT_NOT_READY` and leave no way out of the review but Discard (`ImportReview.tsx:186-198`). Server side the approve is atomic and a double approve returns 409, so this is recovery UX only.
- P2 `error.FOOD_IMAGE_CHANGED` has no translation, so Arabic users see English backend text.
- P2 After an edit-mode assign failure the chosen image is discarded (`ProductEditor.tsx:695-701`).
- P3 The import poll repeats errors every 3 s with no backoff (`MenuImportWorkspace.tsx:105-112`); image choices live in `sessionStorage` only (a handoff-deferred decision).
- P2 Touch targets and sticky-footer density in import review on 320–360 px.

**Permissions, entitlements, Branch scope**
- P2 View-only members get no explanation and cannot open a product at all (the editor route requires manage); the list shows a disabled switch (`ProductList.tsx:203-208`).
- Gating is otherwise consistent; Menu management is all-branches only by design; import additionally needs the `MENU_IMPORT` entitlement.

**Loading, empty, stale, failure, mutation recovery**
- Loading, no-menu, no-category, no-products, API-failure-with-Retry and partial-create states exist. Missing: "Clear filters" on no-match, a stale marker when a refresh fails over loaded data, a failed menu refresh hides the selector (`MenuContextBar.tsx:333`), no offline detection, no conflict / stale-update state.

**Mobile and desktop**
- P2 Most controls are below 44 px (`Switch` 28 px, `Button` `sm` 32 px / `icon` 36 px, reorder arrows 32 px, category pencil 24 px and hover-only on desktop); long names truncate to one line with no way to read them on a phone; the editor's Save is in a top sticky header only. RTL uses logical utilities and `dir` isolation throughout (good). Page overflow was not measured.

**Tests and CI**
- No test asserts behaviour of `ProductList`, `ProductEditor`, `MenuWorkspace` or `capabilities.ts`; no e2e covers find / edit / sold-out / price / create; no web test covers import review recovery or `useImageSuggestions`.
- **CI gap (verified by search of `.github/workflows`):** `products-http.e2e-spec.ts`, `product-variants-http.e2e-spec.ts`, `menu-import-http.e2e-spec.ts`, `products.controller.spec.ts` and `create-product.dto.spec.ts` are referenced by **no** workflow; `products.service.spec.ts` appears only in the path-filtered `platform-food-image-library.yml`; no workflow runs the full API suite. Baseline run locally (Node 24.15.0, Prisma client generated, no database): `create-product.dto`, `update-product.dto`, `products.controller`, `products.service`, `modifiers.service` specs — 5 suites, **163 tests passed**. The HTTP e2e suites need PostgreSQL and were **not** run by me.

## 4. Phase 6A — frontend improvements [FE]

All PRs: no API, schema or dependency change; Arabic RTL + English LTR; 320 / 390 / 1365 px; keyboard and focus; reuse the existing design system and `lib/menu` / `lib/staff` helpers; one focused PR each; no unrelated refactors.

```mermaid
flowchart LR
  A0["6A-0 baseline tests and CI"] --> A1["6A-1 safe save and dirty state"]
  A0 --> A2["6A-2 list states and copy"]
  A2 --> A3["6A-3 daily operations strip"]
  A1 --> A4["6A-4 context in URL"]
  A4 --> A10["6A-10 split editor"]
  A1 --> A5["6A-5 pricing and mobile editor"]
  A2 --> A6["6A-6 first use"]
  A2 --> A7["6A-7 reorder and performance"]
  A0 --> A8["6A-8 import and image recovery"]
```

`M` = `apps/web/src/app/staff/restaurants/[restaurantId]/menu`.

### 6A-0 — Menu & Products test baseline and CI wiring (no behaviour change; do first)
- **Why:** nothing protects the list or editor today; every later PR needs a safety net.
- **Files:** new `apps/web/e2e/menu-m0/` (config, fixture + stub for menus / categories / products / variants / availability, specs), `.github/workflows/wayta-feature-regression.yml`.
- **Acceptance:** specs pass on current `main` with **zero** changes under `apps/web/src` or `apps/api/src`; they assert behaviour that must be preserved (find and open a product, sold-out switch confirmation and failure restore, single-price and size-priced edit, create + partial-create recovery banners, permission matrix: `menu.view` only / `menu.manage` Branch-scoped / full scope, states: no menu / no category / no products / no match / API failure + Retry, RTL and 320 / 390 / 1365 smoke). CI runs them; the existing product / modifier / variant **API unit specs** are added to the API jest step; the products / variants / menu-import **HTTP e2e** are wired into a PostgreSQL-backed job **after** a baseline run shows they pass (otherwise their failures are reported, not silently skipped).
- **Tests:** the suite itself, plus a documented mutation check on a sampled assertion.

### 6A-1 — Safe editor save and unsaved-change guard
- **Files:** `M/products/ProductEditor.tsx`, new `lib/menu/product-form-diff.ts` (+ unit test), `lib/i18n/messages/product.ts`.
- **Acceptance:** PATCH sends only fields changed from the loaded server snapshot; availability is sent only through its dedicated endpoint and only when the user changed it; saving an unrelated field never reverts a concurrent sold-out toggle (e2e: stub changes availability between load and save); a dirty indicator and a leave guard (browser unload and the back link) cover header-Save fields; sections that save immediately are labelled as such; failure keeps the form and the dirty state.
- **Tests:** unit for the diff; e2e for the concurrent toggle, guard, failure, RTL.
- Note: this narrows the overwrite window but does **not** add real concurrency control (that is D5 in 6B).

### 6A-2 — Product list states, copy and read-only honesty
- **Files:** `M/ProductList.tsx`, `M/StatusBadges.tsx`, `M/MenuWorkspace.tsx`, `messages/menu.ts`, `messages/product.ts`.
- **Acceptance:** approved wording "Hidden from guest menu" (inactive) vs "Sold out temporarily" using `AvailabilityBadge`, never colour alone; view-only members get a static badge (no disabled switch) and a read-only note; "Clear filters" on no-match; All-view empty copy corrected; reorder-disabled reasons explained in All view; long names wrap to two lines; list controls ≥ 44 px below 1024 px; the availability switch is disabled per row, not globally.
- **Tests:** contract + e2e permission matrix, RTL, long Arabic / Latin names.

### 6A-3 — Daily operations strip (Concept D)
- **Files:** new `M/DailyOperationsStrip.tsx`, `M/MenuWorkspace.tsx`, small `lib/menu` derivation (+ unit test).
- **Acceptance:** appears only when the current menu scope genuinely has sold-out or inactive products; counts come from loaded data only (no stock counts, no invented analysis); each chip applies the existing availability / status filter; hidden or marked unknown while the list is loading, failed or stale (the D1 truthfulness rule); not a second dashboard.
- **Tests:** unit for derivation; e2e for filter application and hidden / stale states.

### 6A-4 — Menu context in the URL (return to where you were)
- **Contract (to be documented in the PR):** `/menu?menu=<id>&category=<id|all>&q=&status=&availability=`, read once on the server page and **validated** against the loaded menus / categories (unknown or malformed values ignored), the same entry-hint pattern as `lib/staff/branch-scope-url.ts`; the editor's back link and post-save return use it, including the All view.
- **Files:** `M/page.tsx`, `M/MenuWorkspace.tsx`, `M/ProductList.tsx`, `M/products/ProductEditor.tsx`, new `lib/menu/menu-context-url.ts` (+ unit test).
- **Acceptance:** edit from All view returns to All view with search and filters; invalid parameters fall back safely; no API change.
- **Tests:** unit for parse / validate; e2e for the round trip.

### 6A-5 — Pricing clarity and mobile editor ergonomics
- **Files:** `M/products/ProductEditor.tsx`, `M/products/VariantsSection.tsx`, messages.
- **Acceptance:** for size-priced items the disabled base-price input is replaced by a read-only "from <cheapest size>" line with an "Edit sizes" link; inline per-field errors with focus to the first invalid field (reuse the existing staff `focus-invalid-field` helper); on phones a sticky Save above the bottom navigation and safe area; switches and section pills ≥ 44 px. **No** new price rule (a "price must be > 0" requirement is a 6B readiness decision, D3).
- **Tests:** unit / contract for the price display, e2e (single-price and sized, 320 / 390 px, RTL).

### 6A-6 — First-use guidance and secondary actions
- **Files:** `M/MenuWorkspace.tsx`, `M/ProductList.tsx`, `M/MenuContextBar.tsx`, `M/CategoryNavigation.tsx` (empty states only), `M/StartFreshMenuAction.tsx`, messages.
- **Acceptance:** no menu → create the first menu → create the first category → add the first product, without banners; Add Product is visible with guidance (CTA to create a category) when none exists; "Start fresh" moves into a secondary "Manage" menu with its current confirmation and behaviour unchanged; manage menus / categories stay discoverable.
- **Tests:** e2e first-use sequence and permission variants.

### 6A-7 — Reorder safety and list performance
- **Files:** `M/MenuWorkspace.tsx`, `M/reorder.tsx`, `M/products/ProductEditor.tsx` (data loading only).
- **Acceptance:** an in-flight lock for reorders; `ORDER_MISMATCH` triggers a refetch with a specific message; product counts no longer refetch every product on each category change; the editor no longer loads the whole restaurant to open one product **if** the list-by-category read is sufficient (otherwise deferred to D8, which would need a single-product read). **Measure first** with 50- and 200-product fixtures; add windowing only if the measurement shows a need.
- **Tests:** unit for the reorder queue; e2e for overlapping moves and the mismatch path.

**Delivered (2026-12-06, draft PR — frontend only, no API, schema or dependency change).**

*Reorder safety.* The coordination rules are a pure module (`lib/menu/reorder-coordinator.ts` + unit test): one write per
list at a time (the lock is taken in the same tick as the tap, in a ref, not in state), a move made while a write
runs is **queued** and sent as the next write when that one finishes (never as an overlapping write), a write whose
Menu or Category the User has left is marked stale and its late answer is dropped, and every failure ends in an
authoritative reload of the Backend's order. `ORDER_MISMATCH` (409) now has its own message in English and Arabic
("This list changed somewhere else — items may have been added, removed or reordered. The list was reloaded — try again."); the generic "could not save" text
stays for the other failures. The controls are disabled while the order is being saved and the list says so
("Saving the new order…"). The Category rail follows the same rules as the Product list.

*Reorder consistency and recovery locking (stabilization of the same PR).*
- **The optimistic order is kept apart from the authoritative data.** A move the Backend has not confirmed is an order
  of ids laid over the authoritative list for display only (`applyOrder`); `categories`, `products` and the catalogue
  snapshot only ever take what the Backend answered or confirmed. So a failed write, or a list the User has left,
  leaves no guess behind, and "All products" is never built from an unconfirmed (or abandoned, queued) order.
- **Every failed or uncertain write is reconciled where it happened,** even when the User is somewhere else by then:
  the list's own authoritative read (one Category or one Menu's Categories, never the whole catalogue) goes into the
  snapshot. A write that *succeeds* after the User left and came back is followed by a read of the revisited list.
- **The list stays locked until that read succeeds** (`saving` → `recovering`), in the synchronous coordinator as well
  as on screen, so no reorder is ever built on an unreconciled list. A recovery whose read fails says so ("…may not be
  accurate. Reordering is paused") and offers Retry, which reads again and **never repeats the write**. Unrelated lists
  keep working. The failure explanation ("The list was reloaded") is shown only after the reload really happened.
- **Membership and Category order follow the Backend.** A successful recovery of a Category replaces that Category's
  membership in the catalogue snapshot (Products added elsewhere appear, removed ones go; an existing row keeps what the
  snapshot knows, so a confirmed availability stays, and a new row takes the answer plus whatever was confirmed since
  the read began), so All products and the rail counts follow without a whole-catalogue read. A confirmed Category
  reorder, and the Category order answered during a Category recovery, rebuild a visible All products view. Known
  limit: a Product another person *moved to a different Category* cannot be told from a removed one by this read; it is
  back with the next full read (reload / Retry).
- **One clock for the snapshot.** Reads and confirmed edits take stamps: a full read replays the confirmed edits that
  are newer than itself, and a reconcile read is dropped when a newer full read was applied and only ever carries the
  *order* (never availability) — so a stale reconcile cannot overwrite a confirmed availability or a newer read.

*Measured first (50- and 200-Product fixtures, `apps/web/e2e/menu-m0/performance.spec.cjs`, the same spec before
and after, same machine, same stub):*

| Step (200 Products) | Before | After |
| --- | --- | --- |
| Workspace opens (All products) | 12 requests, **4** whole-catalogue reads, 292,523 bytes, 1312 ms | 9 requests, **1** whole-catalogue read, 75,413 bytes, 1173 ms |
| Open one Category | 1 request, 0 whole-catalogue reads, 18,100 bytes, 128 ms | 1 request, 0 whole-catalogue reads, 18,100 bytes, 172 ms |
| Open "All products" | 1 request, **1** whole-catalogue read, 72,370 bytes, 181 ms | **0** requests, 0 whole-catalogue reads, 0 bytes, 174 ms |
| Switch Menu | 1 request + **1** whole-catalogue read | 1 request, 0 whole-catalogue reads (233 bytes) |
| Open a Category of the other Menu | 1 request + 1 whole-catalogue read | 1 request, 0 whole-catalogue reads (386 bytes) |
| Open one Product in the editor | 20 requests, 1 whole-catalogue read (72,370 bytes), 1060 ms | unchanged (the D8 deferral below) |

The 50-Product fixture shows the same pattern (75,323 → 21,113 bytes on open; the "All products" view goes from
18,070 bytes to 0). The dev server runs every mount effect twice (React StrictMode), so the "open" row counts two of
everything the first render asks for; the request counts above are the measured ones, not the logical ones.

*What changed.* The Restaurant's Product catalogue is read **once per workspace visit** and kept as a snapshot: the
rail's per-Category counts and the "All products" view are both built from it, so neither a Menu switch, a Category
edit, a Category reorder nor an "All products" navigation reads it again. A local change (a confirmed availability
write, a confirmed order) is written into the snapshot, so the "All products" view never shows an older state than
the workspace knows.

*Deferred to D8, with the reason.* The editor still reads the Restaurant's whole Product catalogue, because within
the existing API the **list-by-category read is not sufficient**: the Suggestions candidates are the *Menu's* whole
Product list (the API can only scope Products to a Category, not to a Menu), and a Product moved to a Category of
another Menu needs that Category's Products for its order. A single-Product read (`GET /products/:id`) plus a
Menu-scoped Product list would let the editor open one Product with exactly the data it needs in one round trip --
that is D8, and it is an API change, so it is not in this PR. **No virtualization was added**: the measurement shows
no rendering problem at 200 Products (the list is a plain list; the request pattern, not the DOM, was the cost).

*Limitations (accepted, documented).* The "All products" view is served from the snapshot: a Product created by
somebody else while the workspace stays open appears after an explicit Retry or a reload, not by itself. Two people
reordering the same list at the same time still end in `ORDER_MISMATCH` -- now explained and reloaded, but the
Backend has no ordering version to merge two writers (that is 6B/D5).

### 6A-8 — Import review and image-flow recovery (frontend-only gaps)
- **Files:** `M/import/ImportReview.tsx`, `M/import/MenuImportWorkspace.tsx`, `M/products/ProductEditor.tsx` (assign retry), `lib/menu-import/*`, `components/menu/ImageField.tsx`, `messages/menu.ts`, `messages/menuImport.ts`.
- **Acceptance:** `ImportReview` maps API errors through `menuImportErrorKey`; after a failed or uncertain approve the review refetches the job and offers a way out ("refresh status" / back), handling `IMPORT_ALREADY_APPROVED` and `IMPORT_NOT_READY` explicitly; `FOOD_IMAGE_CHANGED` has English and Arabic text; an edit-mode assign failure keeps the chosen image for retry; poll backoff with a failure cap; import-review touch targets ≥ 44 px and a non-crowding sticky footer at 320–360 px; the review's default product status is a decision (D7).
- **Tests:** the **first** Playwright suite for import review and image suggestions (stubbed endpoints), component / contract tests for `useImageSuggestions`, RTL and 320–430 px.

**Delivered (2026-12-07; merged as PR #131, merge commit `d5b10bf4…`, not deployed — frontend only: no API, schema, dependency or business-rule change).** Built on `main` at `d02e3799e0918b58c38707fa8e88a7dde59e69e7` (6A-7 / PR #129 and the Guest hotfix PR #130 merged). Nothing from #125 / #126 was duplicated: the existing image-review module (`image-review.ts`), `FoodImagePicker` and `menuImportErrorKey` are extended, not replaced.

*Import approval recovery (`lib/menu-import/approval-recovery.ts`, `ImportReview.tsx`).* Approval is not idempotent on the Backend (the first request claims the job, every later one answers `IMPORT_ALREADY_APPROVED`), so a lost answer cannot be told from a refusal by the answer. After any approval that was sent and did not succeed, the review reads the job's own status and decides from it: `APPROVED` -> the finished state ("This import was added to your menu", counts unknown); `READY_FOR_REVIEW` -> nothing was added, a retry is safe; anything else -> the review is closed with its own explanation and a way out. A definite refusal (validation, permission, image selection) is shown and allows a plain retry. If the answer was lost **and** the status cannot be read, approving stays **locked** (Approve, Suggest, Discard and every draft field are disabled) until *Refresh status* can read it; Refresh never writes. A retry offered after a lost answer re-sends exactly the same approval (same status choice and image selections). The lock is taken synchronously, so a double tap sends one request. Draft edits (saved server-side), image selections and the status choice (kept in state and `sessionStorage`) survive every one of these paths; *Back to menu* leaves without touching the job. Errors go through `menuImportErrorKey` first (now also `IMPORT_ALREADY_APPROVED` / `IMPORT_NOT_READY`), and the same two codes from any other call (an edit, Suggest, Discard) are settled from the status too.

*Image assignment recovery (`lib/menu/image-assign-recovery.ts`, `ProductEditor.tsx`, `CategoryNavigation.tsx`).* `FOOD_IMAGE_CHANGED` has English and Arabic text. A failed edit-mode assignment no longer drops the chosen image: it stays selected (unsaved work), Save retries only the image (the fields already saved are the new baseline; in the Category dialog the unchanged fields are not written again), and after an answer that could hide a commit (no answer, 5xx, or `FOOD_IMAGE_SELECTION_CHANGED`) the editor reads the image path the Backend holds: equal to the choice -> success, nothing repeated; different -> the choice stays and that path becomes the retry's `expectedCurrentImageAssetPath`; unreadable -> kept as "uncertain" and the next Save checks again. Stale-response guards, ownership and the safe-save plan are untouched. Known limit: a Category edit that also *moved* the Category closes its dialog with the move, so its choice cannot stay.

*Polling (`lib/menu-import/job-poller.ts`, `MenuImportWorkspace.tsx`).* The 3 s `setInterval` is replaced by one request at a time (the next is scheduled only after the previous one settles), back-off 3 s -> 6 -> 12 -> 24 -> 30 s after failures, a stop after 5 failures in a row, at once on a definite refusal (a 4xx other than 408 / 429), or after 12 minutes of following (the Backend fails a job stuck for 10), an in-flight read aborted and a late answer dropped on navigation, and no timer once the job settles. Each stop shows "We lost touch with the import" with *Check again* (one immediate read) and *Back to menu*.

*Mobile review.* Every interactive control of the review is at least 44 px (inputs, selects, include checkboxes via their label, text buttons, the footer actions); the footer is a compact two-column action grid under 640 px, capped at 55% of the screen with its own scroll, sits above the mobile navigation, and a field focused further down the list is scrolled clear of it. The review root is `display: contents` so the footer's sticky containing block is the whole workspace column: inside the shorter block a tall footer was partly *under* the navigation at the top of the page (found by the new browser test). Arabic RTL and English LTR are asserted at 320 / 360 / 390 / 430 px.

*Not changed / remaining.* D7 is pending: the review's default status stays `ACTIVE`. `FoodImagePicker` (the "More alternatives" dialog, shared with the product editor) was not resized. A poll that is paused is not resumed on its own when the connection returns (by design: explicit recovery).

### 6A-9 — Documentation drift (docs-only)
- Reconciled as part of the owner's 2026-12-08 request to record the current decisions and resume UX. PR #111 and #125 are verified merged; their handoff records historical draft checkpoints as historical. MENU_SPEC clarifies that generic Product/Category create/update DTOs still do not accept raw image paths; authorized dedicated upload/remove and shared-library assignment flows already exist under the approved image amendments. No API, permissions, storage or product behavior changed. Verified merged via #135; milestone closed.

### 6A-10 — Product Navigator (was: desktop split editor; D9 decided, DEC-079)
- **Status (2026-12-09):** PR 1 [#136](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/136) **merged**; PR 2 [#137](https://github.com/Elmo-Tech/restaurant-qr-platform/pull/137) **merged** (`46a8847aa333a6e8801315d0a39643603cc2e180`). PR 2 as built: a desktop-only (>= 1024 px, edit mode) **Products** button in the editor header opens a collapsed-by-default overlay panel (absolutely positioned under the header, up to 26rem wide, never docked or pinned) with search, a Category filter, current-product highlight and previous / next within the product's Category, listing the current Menu's products from the catalogue the editor already loads (no extra request, no API / schema / dependency change). Rows and previous / next are real `/menu/products/[id]` links carrying the 6A-4 context, so deep links and Back / Forward work and the new navigation links use the 6A-1 unsaved-change guard (browser history traversal is still unguarded); the editor (625 / 700 / 1116 px), the Guest preview (380 px), the 150 px header and the mobile focused editor are unchanged. Section pills and in-page links use the measured header height (`--product-header-h`) instead of the fixed 160 px offset. Tests: `apps/web/e2e/menu-m0/product-navigator.spec.cjs` and `apps/web/src/lib/menu/product-navigator.test.mjs`.
- **Decision (2026-12-09, owner, DEC-079):** after the design review ([REVIEW.md](../03-ui-ux/wayta-approved/evidence/menu-6a-10-design-review/REVIEW.md): real-UI audit with screenshots, width analysis at 1365 / 1440 / 1920 px, comparison of A focused editor / B optional navigator / C persistent split, interactive prototypes) the owner chose **B: an optional, collapsed-by-default Product Navigator, overlay-only**, with search, category filtering and previous / next navigation, reusing the data the editor already loads, real routes and the existing unsaved-change protection, with editor and Guest preview dimensions unchanged and the mobile focused editor untouched. **Not approved:** a persistent split, pinned or docked navigation. **Two PRs:** *PR 1* — evidence, DEC-079, handoff and three layout fixes found in the review (the sticky header covered about 30 px of the sticky Guest preview; the preview card cut size names to "Sin…"; the floating Help button covered the end of the preview), no navigator; *PR 2* — the navigator, started after PR 1 was reviewed and merged (**PR 1 = #136, merged**; **PR 2 = #137, merged**). The block below is the original 2026-12-01 proposal, **superseded** by this decision (its acceptance line, a split at >= 1365 px, would leave the editor about 281 px wide) and kept as written for the record.
- **Files:** new route-preserving layout under `M/`, `M/products/ProductEditor.tsx` (extract data loading into a hook; keep mobile as the focused page), `M/ProductList.tsx`.
- **Recommendation:** a route-preserving split (nested layout) so deep links, Back and the editor lifecycle stay intact, rather than an in-place side panel. Depends on 6A-1 and 6A-4. Largest 6A PR; do last.
- **Acceptance:** at ≥ 1365 px the list stays visible beside the editor; deep links and Back work; below that the focused editor is unchanged; no change to the save model.
- **Tests:** e2e deep link, Back, list context preservation, RTL.

## 5. Phase 6B — Create → Complete → Review → Activate [XL]

> **Historical proposal, not current instructions.** Sections 5–9 below retain the original alternatives and audit limits. Use the [6B-0 review](PHASE_6B_PRODUCT_CREATION_CONTRACT.md) instead: guided create is INACTIVE, zero prices remain valid, duplicate protection and concurrency are required, D7 stays ACTIVE, D8 is deferred, DEC-079 stands and saves remain sequential. Refetch alone, `expectedUpdatedAt`, a mandatory default size and unconditional API rollback are not the recommended contract.

### 5.1 Original baseline (**verified** = checked by me in the code; unmarked = from the backend audit with `path:line`, not re-read by me)
- `POST /restaurants/:id/products`: `status` and `availability` are **required** in the DTO (`create-product.dto.ts:68-76`, **verified**), no DB default (audit), either value accepted; `basePrice` may be `"0"` (audit). The web sends `status: 'ACTIVE'` by default (`ProductEditor.tsx:94,539`, **verified**).
- No readiness validation on create or on a switch to ACTIVE (`products.service.ts:437-498,605-607`, audit). No explicit activate route (**verified**: the product controller's routes are list, create, patch, availability, order, image, translations); `PATCH status` is a plain write and transitions are unrestricted (audit).
- No `Idempotency-Key` and no version precondition anywhere under `apps/api/src/menu` (**verified** by search); no uniqueness on product or variant, so a retried create duplicates (audit, `schema.prisma`).
- Variants are per-call CRUD (no atomic create-with-sizes); base price is forced to the cheapest active size; custom add-on group create has no uniqueness; preset apply is protected (all audit).
- Guest visibility (audit, `public-menu.service.ts`): only primary + ACTIVE menu, ACTIVE category, ACTIVE product (and ACTIVE sizes / groups / options); SOLD_OUT stays visible; an ACTIVE product with price 0, no image or no secondary translation is **not** hidden. Ordering needs product ACTIVE and AVAILABLE.
- Image is nullable and not required for activation; there is no rule tying activation to translations (audit).

### 5.2 Original decision options (superseded by the 6B-0 review)

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| D1 | Enforcing "starts INACTIVE" | (a) `status` optional on create, default `INACTIVE`; (b) server forces `INACTIVE` and ignores the client | (a): additive and backward compatible; the new web sends `INACTIVE` explicitly. Old web keeps sending `ACTIVE` until it is updated |
| D2 | Activation path | Dedicated `POST …/products/:id/activate` **and** the same readiness check on any `INACTIVE → ACTIVE` via `PATCH`, vs activate-only with `PATCH` left open | Both paths guarded, otherwise `PATCH` bypasses the check. Consequence: reactivating a legacy product that fails readiness is blocked until fixed (see D6) |
| D3 | Readiness check set (stable codes) | Required vs optional | **Required:** valid default-locale name; category in scope; valid price (and whether `0.00` is allowed — **owner decision**); if sizes apply, at least one ACTIVE size with a valid price and exactly one default. **Not blocking:** image, secondary translations, add-ons, suggestions, discount |
| D4 | Duplicate prevention | Idempotency-Key on `POST /products` (needs a migration and a stored key + fingerprint, like orders) vs refetch-before-retry with no backend change | Ship refetch-before-retry in the web first (no claim of idempotency); add Idempotency-Key only if the owner wants a hard guarantee |
| D5 | Concurrency | Optional `expectedUpdatedAt` precondition on `PATCH` and `activate` → 409 `PRODUCT_CHANGED`, vs none | Include on `activate` and `PATCH`, optional for backward compatibility |
| D6 | Legacy products | Backfill / auto-fix vs leave | Leave. No backfill; existing ACTIVE products stay ACTIVE; readiness applies only on `INACTIVE → ACTIVE` |
| D7 | Import approve default | UI default `ACTIVE` today (`ImportReview.tsx:63`) | Review is already the explicit gate; default the review's status choice to `INACTIVE` (frontend only, API unchanged) — confirm |
| D8 | Single-product read | Add `GET …/products/:id` vs keep list-by-category | Only if 6A-7 / 6B-4 show a need; not assumed |
| D9 | Split editor shape | **Decided 2026-12-09 (DEC-079):** Approach B — optional, collapsed-by-default Product Navigator, overlay-only (not a persistent split, not pinned). Options weighed: A focused editor / B navigator / C persistent split | Revised from the original recommendation (route-preserving split). Evidence: REVIEW.md. Delivered as two PRs (section 4, 6A-10) |
| D10 | One-shot atomic create (product + sizes + translations) | Single transaction vs sequential with reconciliation | Sequential with reconciliation; no bundle endpoint |

### 5.3 Original PR sequence (superseded)

- **6B-0 — Contract review (docs-only):** review and obtain owner decisions on D1–D8 and D10; retain D9 as decided by DEC-079; the readiness check set with stable error codes; request / response shapes; compatibility and rollout order; the test plan. **Gate:** owner sign-off.
- **6B-1 — API: readiness, activate, default INACTIVE** [XL]
  - **Files:** `apps/api/src/menu/products.controller.ts`, `products.service.ts`, `dto/create-product.dto.ts`, new `dto/` for activate and readiness, new pure `product-readiness.ts`, OpenAPI decorators, `docs/01-domain/MENU_SPEC.md` + API docs; specs `products.service.spec.ts`, new `product-readiness.spec.ts`, `products.controller.spec.ts`, `test/products-http.e2e-spec.ts`.
  - **No migration** (readiness is computed). The transition check and the status write run in one transaction with a row lock.
  - **Acceptance:** create without `status` → `INACTIVE`; `GET …/readiness` returns `{ ready, checks[] }` with stable codes; `POST …/activate` returns the product when ready, otherwise `409 PRODUCT_NOT_READY` listing failed checks; `PATCH status: ACTIVE` goes through the same guard (D2); `ACTIVE → INACTIVE` unrestricted; activation never changes availability; `menu.manage` + all-branches required; tenant isolation and CSRF unchanged; legacy ACTIVE products unaffected until reactivated; import approve unaffected.
- **6B-2 — API: idempotent create** (only if D4 chooses it) [XL, migration]: stored key + request fingerprint, same key + same body returns the original, same key + different body returns 409, concurrent same-key specs, retention; forward-only migration (custom SQL if needed).
- **6B-3 — API: optimistic concurrency** (only if D5 chooses it) [XL]: optional `expectedUpdatedAt` on `PATCH` and `activate`, 409 `PRODUCT_CHANGED`; backward compatible.
- **6B-4 — Web: guided create, Setup & Review, explicit Activate** [FE on top of 6B-1]
  - **Files:** new guided steps under `M/products/new/`, `M/products/ProductEditor.tsx` (trim create mode), new `lib/menu/product-readiness.ts` (wrappers + types), `lib/menu/api.ts`, messages.
  - **Acceptance:** Basics → Pricing → Visibility review → **Create inactive**; lands on the persisted edit route in a Setup & Review state with a readiness checklist taken from **server** state; Activate is explicit, permission-gated and enabled only when the server says ready; activation is never confused with availability or Menu / Category status ("Hidden from guest menu" vs "Sold out temporarily"); a failed or uncertain create refetches before any retry and never duplicate-creates; optional add-ons and suggestions can be skipped and never block activation; per-section save and error states.
- **6B-5 — Web: section recovery** [FE]: refetch-before-retry for add-on preset / group, translations, image and sizes after uncertain failures; a "continue where you stopped" path using the persisted product id.
- **6B-6 — Cross-layer verification and rollout runbook** (no deploy): real-PostgreSQL HTTP e2e of the full create → complete → review → activate path, mixed-version tests, runbook.

### 5.4 Original compatibility, rollout, rollback assumptions (superseded)
- **Order:** API first (additive: `status` optional, new routes), then web. An old web against the new API keeps working (it sends `status` explicitly); its `PATCH status: ACTIVE` may now receive `409 PRODUCT_NOT_READY` and show a generic error — an accepted, temporary degradation unless the owner prefers a softer D2.
- **Rollback:** web revert is harmless; products created INACTIVE stay INACTIVE and safe. API rollback is safe for data (no migration in 6B-1). 6B-2 / 6B-3 migrations are forward-only; rolling the API back leaves the added column / table unused.
- **Not changed:** guest-visibility rules, pricing, promotions, orders, tenant / Branch isolation, permissions.

## 6. Test strategy and CI wiring

The baseline wiring below has already landed in `.github/workflows/wayta-feature-regression.yml` (Menu units, `menu-products-postgres`, Menu M0). Extend it rather than recreating it. See the 6B-0 review for the additional required tests.

| Layer | Plan |
| --- | --- |
| Web unit / contract (`node --test`, Node 24) | form diff, context-URL parse, readiness mapping, daily-operations derivation, reorder queue, capability matrix (reuse the Dashboard D2 matrix pattern with real `lib/menu/capabilities.ts`) |
| Web browser (shared K2 runner, stub API) | new `menu-m0` baseline (6A-0), then per-PR specs: permission matrix, states, RTL, 320 / 390 / 1365 px, keyboard / focus, long names, 50 / 200 items |
| API unit | add the existing product / variant / modifier specs to CI now (baseline: 163 tests pass); readiness and activation specs in 6B-1 |
| API HTTP on PostgreSQL | wire `products-http`, `product-variants-http`, `menu-import-http` into a PostgreSQL-backed job (after a baseline run); 6B adds activation, readiness, default status, concurrency / idempotency cases |
| Cross-surface | create via web stub flow → activation visible in the guest menu contract tests; import approve unaffected |
| Quality gates | typecheck (web + API), ESLint on changed files, `git diff --check`, Prettier on API feature files per the existing steps |
| Not claimed until run | physical device, real page zoom, screen reader — tracked as pending pre-production validation (as for Phase 5) |

## 7. Spec / code conflicts to report (not silently resolved)

**Disposition at 6B-0:** preserve Restaurant-wide scope under AUTH_TENANCY_SPEC §65N; D1 applies to the new guided path, not Import. Items 3 and 4 were reconciled by #135. See the [contract review](PHASE_6B_PRODUCT_CREATION_CONTRACT.md) for evidence, other conflicts and owner gates.

1. **Branch Product Overrides:** `AGENTS.md` §30 and `MENU_SPEC.md` describe them; there is no model or code (`schema.prisma`, `apps/api` — **verified**). Menu availability is restaurant-wide today. The approved UX record forbids inventing branch-specific stock. Needs an owner decision on whether Phase 6 stays restaurant-wide (assumed here).
2. **Approved "starts INACTIVE" vs code default ACTIVE** — intentional, resolved by 6B.
3. **`MENU_SPEC.md:210`** says the primary image is not client-writable; the code writes it.
4. **Handoff status drift** in the Smart Image Matching handoff document (still "draft PR #111").

## 8. Scope, non-goals and what was not read

- **Out of scope for Phase 6:** Branch-level product state; hard delete / archive of Menu, Category or Product; bulk product mutations; draft persistence beyond an INACTIVE product (no `DRAFT` enum); Offers, Promotions, Menu Design, QR sharing (Phase 9); the two release-readiness tasks (Backend Branch-filter correctness, API entitlement enforcement) — separate tasks; the GuestHero lint errors; deployment.
- **Not read by the audits (no claims made):** `ProductPreview`, `use-addons-preview`, `discount.ts`, `use-translations-editor`; `ModifiersSection` beyond lines 252–430; `VariantsSection` beyond 1–140; `CategoryNavigation` lines 220–560 and 820–1142; `MenuContextBar` 500–756; `menu-import.service.ts` 390–510 and 630–875; the option / preset DTOs and some HTTP status codes; `BranchManagementAccessGuard` usage; what `food-image-taxonomy-http.e2e-spec.ts` covers beyond the assign / archive / delete races. Product-variants guard chains were taken from e2e test titles. Nothing about page overflow or runtime behaviour was measured; no HTTP e2e suite was run.

## 9. Original approval request (superseded; 6A closed)

1. Approve (or amend) the Phase 6A PR list and order, starting with **6A-0**.
2. Decide **D1–D10** (and the section 7 conflicts) so **6B-0** can be written as the single reviewed contract; until then 6B-1 and later are not started.
3. Confirm that wiring the existing product / variant / import API tests into CI (6A-0) is in scope and may run before any feature work.
