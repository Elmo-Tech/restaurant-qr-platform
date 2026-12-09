# Phase 6A-10 design review — Menu & Products editor: focused editor vs navigator vs split

Status: **Design review (2026-12-09). Owner decision recorded the same day: Approach B, optional overlay-only Product Navigator ([DEC-079](../../../../00-product/PROJECT_DECISIONS.md)); the review text below is kept as it was presented. Not an implementation of the navigator, not a deployment.** 6A-10 is paused behind this gate (owner direction 2026-12-09, recorded in [DEVELOPMENT_HANDOFF.md](../../../../00-product/DEVELOPMENT_HANDOFF.md) and the [Phase 6 plan](../../../../05-future-proposals/PHASE_6_MENU_PRODUCTS_PLAN.md)). No application code, API, schema or dependency was changed. Nothing was merged or deployed. Everything below is documentation, screenshots of the real UI, and a static prototype.

Basis: `origin/main` at `657ecbca4a8a4b1c590b6a22f7ec1b3993230f7b` (6A-0 to 6A-8 merged). Real Next.js Staff UI (webpack dev server, Node 24.15.0) driven by Playwright 1.65.1 / Chromium against the existing Menu M0 stub API with a deliberately complex catalogue. Nothing here is evidence about the Backend.

## 1. Recommendation (read this first)

**Recommended: Approach B — an optional, collapsed-by-default product navigator opened from the editor header — with the focused editor (A) staying the default layout at every width. Keeping A unchanged is an acceptable outcome. Approach C (persistent split) is not recommended at the 1365 px breakpoint the original 6A-10 text assumed.**

Why, from the evidence below:

1. **The editor is already width-constrained.** At 1365 px the editor form is 625 px wide beside a fixed 380 px Guest preview (measured). A persistent 320 px list takes the editor to **281 px** (1365) or **356 px** (1440) unless the Guest preview stops being docked. Only at 1920 px does a full split fit (editor 772 px).
2. **Fitting C at 1365 / 1440 means removing the always-visible Guest preview** (it becomes a slide-over). The preview is existing, approved functionality that the owner asked to preserve.
3. **A list beside the editor does not shorten the editor.** The complex product page is 6.4–6.6 k px tall (≈ 8.6 screens at 1365×768) and Sizes + Add-ons are 61 % of it. The real usability pain inside one product is length; a list does not touch it. The navigator does not either — the point is only to switch products without losing place.
4. **On the prototype task counts, B gives the switching benefit of C at no editing-space cost** (section 6): the same-category task is 6 clicks with prev/next (C: 6, A: 8) and every list-beside approach avoids 4 of the 5 page changes. For a cross-category task all three need 11 interactions, so the benefit is not about click count.
5. **B is additive and local.** It can reuse what the editor already loads and render rows as real links, so deep links, Back and the existing leave guard keep working (section 7). C needs the larger data-loading and layout change the plan already calls "the largest 6A PR".

Honest limits of this recommendation: no usability test and no usage data were available (screen sizes and how often staff edit several products in a row are unknown). The prototype click counts are a count, not user testing. If the owner prefers zero change, A plus the small fixes in section 8 is a sound outcome.

## 2. Method and evidence inventory

| What | Where |
| --- | --- |
| Real-UI capture harness (reuses the Menu M0 stub unchanged; only supplies data) | `capture/` (`fixtures.cjs`, `capture.spec.cjs`, `run.sh`) |
| Real-UI screenshots (EN LTR, AR RTL, 1920 / 1440 / 1365 / 1024 / 768 / 390) | `screenshots/` |
| DOM measurements (sidebar, main, columns, sections, header, page height) | `screenshots/measurements.json` |
| Interactive prototypes of A / B / C | `prototypes/index.html` (+ `README.md`) |
| Prototype screenshots and measured prototype widths | `prototypes/shots/`, `prototypes/shots/measurements-prototype.json` |

Representative catalogue (all in the real UI): **Smokehouse Double Burger** (3 sizes, 4 add-on groups incl. a size-scoped one, Arabic translation, 15 % discount, featured, image); **Margherita Napoletana** (4 sizes, 3 add-on groups, fixed-amount scheduled discount, Arabic); **Charcoal-Grilled Chicken Shawarma Family Platter…** (very long EN and AR names, sold out, 3 sizes); **Fresh Mint Lemonade** (simple, single price); **Basbousa with Ice Cream** (hidden, no translation, no image); plus 12 filler products over five categories. Images are generated SVG placeholders.

Re-run: `bash docs/03-ui-ux/wayta-approved/evidence/menu-6a-10-design-review/capture/run.sh` (Node 24, env-free tree, Playwright tooling as in `apps/web/e2e/menu-m0/README.md`). Open the prototype by double-clicking `prototypes/index.html`.

## 3. Audit of the current UI

### 3.1 Structure (verified in code and on screen)

- **Staff shell:** a 256 px dark sidebar (`RestaurantSidebar`, `w-64`, sticky, shown from 1024 px, not collapsible) + a 56 px top bar with breadcrumbs. Below 1024 px: mobile header and bottom navigation, no sidebar.
- **Menu & Products workspace** (`/menu`): page header, three tabs (Menu & Products, Modifier Library, Offers), menu bar (selector, Primary / Active badges, Edit Menu, New Menu, Manage), then at ≥ 1280 px a 260 px Categories rail beside the Products list (search, status and availability filters, Daily-operations chips, drag reorder, one-tap availability switch, edit pencil).
- **Product editor** (`/menu/products/[id]`, separate route, `ProductEditor.tsx`, 1 824 lines): sticky header (Back to Menu, title, save/dirty state, Save changes, six section pills) and six cards — Basics (image + content-language tabs), Pricing & discount, Sizes, Visibility & organization, Add-ons, Suggestions — with a sticky 380 px Guest preview (Card | Product page, Phone | Wide, Light | Dark) docked from 1280 px. The editor loads menus, categories and the whole product catalogue on mount (`ProductEditor.tsx:327-330`).
- **Mobile:** the focused editor page, sticky Save above the bottom navigation (6A-5).

![Workspace list at 1365](screenshots/list-1365.png)
![Product editor at 1365 (complex product)](screenshots/editor-combo-1365-top.png)

### 3.2 Measured findings

| Fact | 1365 × 768 | 1440 × 900 | 1920 × 1080 |
| --- | --- | --- | --- |
| Sidebar | 256 | 256 | 256 |
| `main` (capped at 1600 px, 40 px side padding at ≥ 1024) | 1109 | 1184 | 1600 |
| **Content width** | **1029** | **1104** | **1520** |
| Editor form column (today) | **625** | **700** | **1116** |
| Guest preview (fixed) | 380 | 380 | 380 |
| Workspace products list (beside the 260 rail) | 745 | 820 | 1236 |
| Page height, complex product | 6601 | 6513 | 6438 |
| Sticky header height | 150 | 150 | 150 |

- **Vertical chrome:** the sticky editor header is 150 px and the top bar 56 px: 206 px (27 %) of a 768 px viewport before any field.
- **Page length:** the complex product is 6.4–6.6 k px; Sizes 1 645 px + Add-ons 2 365–2 373 px = 61 %. The simple product is 2 849 px, the long-name sold-out product 4 630 px.
- **List first fold:** at 1365×768 the first product row starts at y = 565 (page header, tabs and menu bar take about 390 px), so two rows are fully visible before scrolling; at 1440×900 in the All view, three.
- **Overflow:** no horizontal overflow at any measured width (1920 to 390).
- **RTL:** the Arabic editor mirrors correctly (sidebar, columns, pills, preview); long Arabic names wrap.
- **Windows caveat:** these widths come from overlay scrollbars. A classic Windows scrollbar removes roughly 15–17 px from every width above (not measured here), which makes the narrow cases below slightly worse, never better.

### 3.3 Defects seen while auditing (items 1–3 are fixed by PR 1 after the owner decision; the screenshots below are the audit's *before* state)

1. **Sticky header overlaps the sticky preview.** The header is `sticky top-2` and 150 px tall, so it ends at 158 px; the preview aside is `xl:top-32` (128 px). When scrolled, the "Guest preview" title and toggles slide about 30 px under the header (see `screenshots/editor-combo-1440-addons.png`).
2. **Preview size names truncate** at 380 px with three sizes and a discount ("Sin…", "Do…", "Tri…") at every width, including 1920 (`editor-combo-1920-top.png`).
3. **The help button overlaps the last lines of the preview** at ≥ 1024 px (`editor-platter-1440-top.png`).
4. **Editing is long**: see 3.2; no in-page way to collapse a section. Not part of PR 1 or the navigator.

![Sticky header over the preview while scrolled to Add-ons, 1440](screenshots/editor-combo-1440-addons.png)

## 4. Available width and what each approach does to it

Arithmetic (all inputs measured in 3.2; list column 320 px, 24 px gaps, preview 380 px):

| Approach | 1365 | 1440 | 1920 |
| --- | --- | --- | --- |
| **A** focused editor (today) — editor + docked preview | 625 + 380 | 700 + 380 | 1116 + 380 |
| **B** closed (default) | 625 + 380 | 700 + 380 | 1116 + 380 |
| **B** open (overlay over the editor's left part) | editor width unchanged | unchanged | unchanged |
| **B** pinned (optional, content ≥ 1500 px only) | not offered | not offered | 772 + 380 |
| **C** everything docked (list + editor + preview) | **281** (red) | **356** (red) | 772 |
| **C** preview moved to a slide-over | 685, no preview | 760, no preview | not needed |

The prototype reproduces these numbers from its own layout (`prototypes/shots/measurements-prototype.json`; A/B equal the real captures 625 / 700 / 1116, and 688 / 704 / 358 at 1024 / 768 / 390).

Reading it: the narrowest desktop editor the product ships today is 625 px. C at 1365 and 1440 either halves that (and the preview stays) or keeps it by dropping the always-visible preview. At 1920 the split fits comfortably — but staff at 1365 and 1440 would see a different, worse layout, so the editing model would depend on the screen.

![C with the preview force-docked at 1365: editor 281 px](prototypes/shots/C-1365-forced-dock.png)
![C at 1920: list + editor + preview all fit](prototypes/shots/C-1920.png)

## 5. The three approaches compared

| Criterion | A focused (current) | B optional navigator | C persistent split |
| --- | --- | --- | --- |
| Editing space | Unchanged | Unchanged while closed; overlay covers the left part of the form while open | 281 / 356 px with the preview, or no docked preview at 1365 / 1440 |
| Guest preview kept docked | Yes (≥ 1280) | Yes | Only at ≥ ~1800 (or never docked at 1365 / 1440) |
| Switching products | Back, then pick (page change, list re-mounts at the top) | Open, pick (no list page); prev / next in the current Category | One click in the list; Category via the list column |
| Rows visible while choosing | 2–3 in the list view | 6–11 (prototype, 17 products) | 8–13 (prototype) |
| Clarity | Single purpose screen | One extra control in the header; optional | Two lists of context + long form side by side; more to parse at 1365 |
| Consistency across widths | Same everywhere | Same everywhere ≥ 1024 | Different below / above ~1365 / 1800 |
| Mobile | Focused editor | Unchanged (not shown < 1024) | Unchanged (falls back) |
| RTL | Verified in the real UI | Prototype supports `l=ar`; no B Arabic screenshot was captured or reviewed | Mirrored in the prototype (`C-1440-ar.png`, `A-1440-ar.png`) |
| Deep links / Back / leave guard | Existing | Real links keep them (section 7) | Needs the route-preserving layout work the plan describes |
| Implementation size | None | Small, additive (one component + header wiring) | Largest 6A PR (layout, data-loading hoist, keyed editor remount) |
| Risk | None | Low | Medium–high (editor lifecycle, recovery banners, dirty state per product) |

## 6. Prototype evidence (interactive, static data)

`prototypes/index.html` renders the same editor in all three approaches from one data model, in the existing Staff design language (tokens copied from `globals.css`), EN LTR and AR RTL, at 1365 / 1440 / 1920 / 1024 / 768 / 390, with a measurement overlay, an unsaved-changes dialog (B / C product switch, A Back), keyboard operation of the navigator and a click counter. Hash states, for example `#a=B&w=1440&l=en&p=combo&o=1`; the full key list is in `prototypes/README.md`. It is not application code and nothing in it is an approved decision.

![B: navigator open at 1440](prototypes/shots/B-1440-open.png)
![C at 1440 in Arabic RTL](prototypes/shots/C-1440-ar.png)
![Unsaved-changes dialog when switching product](prototypes/shots/guard-dialog.png)

**Click counts (prototype, scripted by me; a count of interactions, not user testing).** "Clicks" counts every click in the stage; a native `<select>` (C's Category control) also needs a second interaction to choose, shown in the interaction total.

| Task | A | B | C |
| --- | --- | --- | --- |
| Cross-category: open Margherita, read the Large size; Shawarma Platter "For 4"; Smokehouse "Double" (start on Burgers list) — interactions | 11 (5 page changes) | 11 (1) | 11 = 9 clicks + 2 select choices (1) |
| Same category: Smokehouse → Classic Cheeseburger → Crispy Chicken Burger, read the price section each time — clicks | 8 (5 page changes) | 6 with prev / next, 8 via the navigator (1) | 6 (1) |

Rows visible without scrolling in the choosing surface (All products, 17 items): A (real UI, from the screenshots) 2 at 1365×768 and 3 at 1440×900; B navigator (prototype) 6 / 8 / 11 and C list (prototype) 8 / 10 / 13 at 1365 / 1440 / 1920. Prototype heights differ from the real UI by a few percent (system-ui font instead of IBM Plex Sans).

What the counts say: a list beside the editor does not reduce cross-category clicks; it removes page changes and scroll resets and, for sequential edits in one Category, saves about two clicks per three products. That is real but modest, and it is the same saving B gets with prev / next.

## 7. Preservation checklist (nothing removed under any approach)

| Existing behaviour | A | B | C |
| --- | --- | --- | --- |
| Menu & Products / Modifier Library / Offers tabs, menu bar, Categories rail, Daily-operations chips, filters, reorder, availability switch (the workspace screen) | unchanged | unchanged | unchanged (the list screen stays; the split replaces the editor screen only at wide widths) |
| Editor sections: Basics, Pricing, Sizes, Visibility, Add-ons, Suggestions; section pills | all | all | all |
| Image + Smart Image Matching, content-language tabs, discount, sizes, add-on presets, suggestions | all | all | all |
| Guest preview (Card / Product page, Phone / Wide, Light / Dark) | docked ≥ 1280 | docked ≥ 1280 | docked only if it fits; otherwise slide-over (a change) |
| Save model (header Save, immediate sections, per-section save) | unchanged | unchanged | unchanged |
| Leave guard (6A-1) | existing | rows are links, so the existing guard (`use-unsaved-changes-guard.ts`: any in-app anchor click confirms) covers a product switch; Back unchanged | needs re-verification for in-layout switches |
| Deep links, 6A-4 context URL, Back to the same Menu / Category / filters | existing | links carry the same `menu` / `category` context | to be re-specified with the nested layout |
| Mobile focused editor + sticky Save above bottom navigation | existing | untouched (navigator not rendered < 1024 px) | untouched (falls back) |
| Arabic RTL, long names, 44 px touch targets below 1024 px | existing | to be verified in the browser suite | same |

## 8. If the owner approves B — outline (not started)

Frontend only; no API, schema or dependency change. Reuse the catalogue the editor already loads. One new client component for the navigator panel (search, Category chips, compact rows with text status, arrow / Home / End / Enter / Esc, focus return), a header button and prev / next, rows as real route links carrying the existing context parameters. First version without "pin" (the prototype's 1920 pin is a possible follow-up). Tests: a new `menu-m0` browser spec (open, search, select, prev / next, leave guard, deep link and Back, RTL, not rendered on mobile) plus the existing 460-case menu suite unchanged. One focused Draft PR, exact-head evidence, independent review; no merge or deployment without separate approval.

Independent of the choice, the defects in 3.3 (header / preview overlap, preview size-name truncation, help button over the preview) were proposed as a separate small change; the owner placed them in PR 1, before the navigator.

## 9. Owner decision (2026-12-09)

1. **Design:** B, the optional collapsed-by-default Product Navigator, **overlay-only**. A persistent split (C), a pinned / docked navigator and any layout change to the editor or the Guest preview are **not approved**. (The prototype's 1920 px pin was therefore not chosen.)
2. **Defects:** the three defects in 3.3 are fixed in **PR 1**, together with this evidence and the decision record (DEC-079, handoff, Phase 6 plan), and without the navigator. Fix notes and exact-head test evidence: `../menu-6a-10-pr1/TEST_EVIDENCE.md`.
3. **Navigator:** **PR 2**, started only after PR 1 is reviewed and merge-approved; frontend only; reuses the existing data, real routes and unsaved-change protection; editor dimensions unchanged; no API, schema, dependency or business-rule change.
4. **D9** is recorded as decided in the Phase 6 plan and DEC-079.

What would have changed this recommendation: usage data showing staff mostly work at ≥ 1800 px or edit many products in a row; usability testing; an owner priority that a persistent list matters more than a docked Guest preview.

## 10. Limitations — what was not verified

- Stub API only; no real Backend, real images or real catalogue size. Generated SVG images.
- Chromium only, on macOS with overlay scrollbars; no Windows scrollbar widths, no Safari / Firefox, no physical device, no real page zoom, no screen reader.
- No usability test, no usage analytics, no device-size statistics. Click counts come from a scripted run of the prototype.
- The prototype is not the product: system-ui font (heights differ by a few percent), fake data and fake buttons (listed in `prototypes/README.md`), some prototype-only Arabic strings, and sizes marked dirty to exercise the guard although the real app saves sizes immediately.
- Capture harness: in several runs the first load after a stub restart stayed blank and the script reloaded once (`ready()` in `capture.spec.cjs`); the cause was not investigated and it is not claimed to be a product issue.
- No accessibility audit of the prototype or the real editor beyond what is visible in screenshots; the prototype's keyboard handling for the navigator and dialog was implemented but not independently verified by me.
- Application tests were not run: no application code changed.
