# Menu & Products M0 browser baseline (Phase 6A-0)

A regression net for the **current** Staff Menu workspace and Product editor, written before any Phase 6A/6B behaviour
change. It drives the real Next.js Staff UI (webpack dev server) against an in-process stub API. **No database, no
real Backend, no secrets, no change under `apps/web/src` or `apps/api/src`.**

Read the results with the stub's caveat: this proves what the UI sends and shows. It is not evidence about the
Backend; the API unit and HTTP suites (wired in `.github/workflows/wayta-feature-regression.yml`) own that.

## Run

```bash
# Node 24 required (the repository engine is >=24 <25). The runner refuses to start if a .env file exists in the tree.
bash apps/web/e2e/menu-m0/run.sh                    # everything
bash apps/web/e2e/menu-m0/run.sh permissions.spec.cjs   # one file
K2_SHOT_DIR=/tmp/shots bash apps/web/e2e/menu-m0/run.sh responsive.spec.cjs   # review screenshots
```

It reuses the shared Kitchen K2 runner (`../kitchen-k2/run.sh`, isolated Playwright 1.65.1 under `.tmp/k2-kitchen/tools`,
Next on `K2_WEB_PORT` 4414, stub on `K2_API_PORT` 4415). In a sandbox that cannot write `~/Library/Caches/ms-playwright`
set `PLAYWRIGHT_BROWSERS_PATH` to a writable folder and install Chromium there once; then run with
`K2_SKIP_BROWSER_INSTALL=1`.

## Files

| File | What it covers |
| --- | --- |
| `stub-api.cjs` | The in-memory API: menus, categories, products, sizes, translations, availability, reorder, image, suggestions, Menu Import jobs and drafts (`seedImport`); `PATCH /categories/:id` and Category image assignment, `fail` / `hold` / `delayResponse` / `afterWrite` controls and call recording. |
| `helpers.cjs` | Reads the shipped EN/AR strings from `src/lib/i18n/messages` (so wording changes fail loudly), stub lifecycle, selectors. |
| `list.spec.cjs` | Product listing, category / menu context, search, status and availability filters, open-in-editor and Back, reorder (and when it is withheld). |
| `availability.spec.cjs` | The one-tap sold-out switch: in-flight state, server-confirmed state, failure restore, INACTIVE vs SOLD_OUT, keyboard. |
| `editor.spec.cjs` | Editing: single price, size (variant) pricing, name / description, category, status, availability, discount, validation, save failure and recovery. |
| `create.spec.cjs` | Create & Continue, redirect to the persisted edit route, **partial-create recovery** (translation / image / size failures) with no duplicate create, staged Smart Image Matching choice. |
| `permissions.spec.cjs` | `menu.view` only, Branch-scoped `menu.manage`, full scope, Menu Import entry gating, editor-route guards, suspended / unauthenticated / session-error, mid-session permission loss. |
| `states.spec.cjs` | No menu, no category, no products, no match, loading, API failure + Retry, offline. |
| `safe-save.spec.cjs` | **Phase 6A-1**: concurrent availability is never reverted, PATCH carries only changed fields, no-op writes are not sent, the dirty indicator through every transition, failed / partial saves keep unsaved edits, duplicate submits and late responses, the unsaved-navigation guard, save-mode labels, staged Smart Image Matching in the edit save; **review fixes**: a delayed product response never overwrites a newer size-derived price or its baseline, a Save clicked while a size write (or the reload that follows a failed write / delete) runs waits for it, size edits stay immediate, and a confirmed server `null` image is never replaced by an older path. |
| `list-states.spec.cjs` | **Phase 6A-2**: plain-language hidden / sold out / available (EN + AR, independent facts, no enum names), read-only honesty (static indicators + note, view-only and Branch-scoped), per-product availability locks (slow / failed / double-tap, confirmed state kept through the refresh) that belong to the workspace and survive category / All-products navigation (returning to the same product, independent writes, failure after navigation, a late older list response), All-products empty copy, no-match + Clear filters, why reordering is unavailable (All view, filters), long Latin / Arabic / unbroken names wrapping and 44px touch targets at 320 / 390 / 768 / 1365 px in LTR and RTL. |
| `daily-operations.spec.cjs` | **Phase 6A-3**: the Daily Operations Strip — sold-out / hidden counts per scope (Category vs All products), overlap (a hidden, sold-out product counts under both), absent when nothing to act on, no counts while loading or after a failed refresh (and back after Retry), chips apply the existing filters (and stay in step with the selects; the category-keyed reset is unchanged), read-only members, confirmed writes reflected at once, pending / failed writes not counted, an older list response cannot revert counts, 6A-2 locks across navigation, layouts with three-digit counts and 44px chips at 320 / 390 / 768 / 1365 in LTR and RTL. |
| `menu-context-url.spec.cjs` | **Phase 6A-4**: the Menu context in the URL (`?menu=&category=&q=&status=&availability=`, `docs/03-ui-ux/wayta-approved/evidence/menu-6a-4/CONTEXT_URL_CONTRACT.md`) — the URL mirrors menu / category / All products / search / both filters with replace semantics (no history entries, no request); reload and pasted-URL restoration; malformed, repeated, unknown, deleted and mismatched ids and unknown filter values fall back safely; editing from All products and from a category returns with the filters intact (strip chips restored as pressed), incl. the browser Back button and Arabic RTL; create / post-create landing keeps the context; direct editor links and the legacy `?menuId=&categoryId=` keep working; unsaved-change guard (6A-1) with a context; category-specific filter reset; a slow list response and a pending availability write (6A-2) across URL rewrites. |
| `first-use.spec.cjs` | **Phase 6A-6**: the complete first-use journey (no Menu → first Menu → first Category → first Product) driven only by contextual empty states; Add Product visible with actionable guidance while no Category exists and never opening the Product editor early; permission variants (view-only, Branch-scoped) with honest read-only guidance and no fake action; failure recovery for the first Menu create, the first Category create and Start Fresh (nothing created, typed values kept, exactly one row after the retry); Start Fresh as a secondary Manage-menu action with unchanged acknowledgement, request body and archival behaviour; keyboard operation of the Manage menu; EN LTR / AR RTL at 320 / 390 px. |
| `reorder.spec.cjs` | **Phase 6A-7**: the reorder safety of the workspace -- one write per list at a time (the controls wait and say so while the order is saved), a move made during a write (queued, sent after it, never overlapping), a write whose list the User has left (never applied to the list on screen), `ORDER_MISMATCH` (its own message and an authoritative reload), a failed write (the Backend's order comes back and the controls work again), the Category rail's own order, Arabic RTL and a phone. Its second `describe` (*reorder reconciliation*) covers the stabilization: a failed reorder after navigating to All products, away-and-back before a successful write settles, an abandoned queued reorder, a second reorder refused while the reload is delayed, a failed reload followed by Retry (no repeated write), an unrelated list that stays unlocked, and a stale reconcile that never overwrites a confirmed availability. Its third `describe` (*membership and Category order*) covers the final consistency fixes: after `ORDER_MISMATCH` the recovery reflects Products added to / removed from the Category in the snapshot, the All products view and the rail counts (also while the User is on All products, and while a confirmed availability must survive a late answer), the wording says the list *changed*, and a confirmed Category reorder or a Category order answered during a recovery rebuilds a visible All products view. |
| `performance.spec.cjs` | **Phase 6A-7**: the request pattern of the workspace and the editor with 50 and 200 Products -- prints the request count, the transferred bytes and the time of every step (`K2_MEASURE_OUT=<file>` writes the lines to a file) and asserts that a Category never reads the whole catalogue and that the workspace reads it once per visit. |
| `import-recovery.spec.cjs` | **Phase 6A-8**: Menu Import approval recovery -- `IMPORT_ALREADY_APPROVED` and `IMPORT_NOT_READY` settled from the job status, a lost answer after the commit never re-approved (`afterWrite`), a safe retry of the same approval with edits / image selections / status kept, the locked state (answer lost and status unreadable) with Refresh status, Back to menu, a double tap sending one request, a permission refusal mapped through `menuImportErrorKey`, Arabic RTL; and job polling on a fake page clock -- no overlapping requests, back-off schedule, stop after the cap, an immediate pause on a definite refusal, Check again, no polling after a settled job or after leaving; **stabilization**: the overall 12-minute deadline holds even when a request never settles (Check again is offered, nothing more is asked, the late answer of the abandoned request is ignored, a restart gets its own full deadline, leaving the page drops a pending request). |
| `image-assign-recovery.spec.cjs` | **Phase 6A-8**: edit-mode Smart Image Matching assignment -- `FOOD_IMAGE_CHANGED` in English and Arabic, the choice kept after a failure, Save retrying only the image (no second product write), an answer lost after the commit recognised from the Backend's image path, an uncertain read recovered on the next Save, and the retry's precondition following what the Backend holds; **stabilization**: an assignment whose outcome could not be read is remembered, and the next Save reads the Backend *before* sending another assignment (chosen image already applied: success with no second PUT; read fails again: choice kept, nothing written; a different image confirmed: explained, then a deliberate retry with the Backend's path as the precondition; fields saved earlier are never rewritten) -- for the Product editor and the Category dialog. |
| `import-mobile.spec.cjs` | **Phase 6A-8**: the import review at 320 / 360 / 390 / 430 px in English LTR and Arabic RTL -- no overflow, 44 px targets, the sticky footer inside the screen above the mobile navigation (default, with suggested images, and the tallest recovery state), a focused field never left under it, and the paused-polling recovery at 320 px. |
| `editor-layout.spec.cjs` | **Phase 6A-10 design review, PR 1**: the sticky Guest preview starts below the sticky header (whatever height the header wraps to) and never extends past the viewport; the end of the preview (Card and Product page) scrolls clear of the floating Help / Guest Menu buttons; size names are shown in full (EN and AR content, a three-size product with a percentage discount); the editor column (625 / 700 / 1116 px) and the Guest preview column (380 px) keep their widths at 1365 / 1440 / 1920 px; the stacked layout below 1280 px (1024 / 768 / 390 / 320, EN LTR and AR RTL) is unchanged. EN LTR and AR RTL. Layout geometry only. |
| `product-navigator.spec.cjs` | **Phase 6A-10 PR 2 (DEC-079)**: the optional, collapsed-by-default, overlay-only Product Navigator — desktop (>= 1024 px) and edit mode only (absent at 1023 / 768 / 390 / 320 px and in create mode); opening it reads nothing and changes no dimension (editor 625 / 700 / 1116 px, Guest preview 380 px, header 150 px, page height) at 1365 / 1440 / 1920 px in EN LTR and AR RTL; listing in Menu order for the current Menu, current-product highlight, hidden / sold-out in text, search (every word, name or description, Arabic diacritic / alef / taa-marbuta spellings, regex characters, 100-character cap), Category filter with counts, empty results and Clear, a clean start on every open, a rename saved in the editor shown at once; long Latin, unbroken and Arabic names; rows and previous / next as real `/menu/products/[id]` links carrying the Menu context, deep links, Back and Forward; **every navigation path (row, previous, next, keyboard Enter, Back to Menu) through the unsaved-change guard** — declined keeps the page and the typed text, accepted navigates, clean never prompts, a running save also asks, no write is ever sent, Enter in the search box never Saves; the destination page's loading, failed (Retry), deleted and late catalogue reads; a slow route change (`Opening …`, latest choice wins); focus into the search box and back to the Products button, Escape from every control, outside press and Tab out, arrow / Home / End keys, roving Tab stop; Arabic RTL placement and mirrored arrows; and the section pills / in-page links landing 0.75rem below the *measured* header at 1024 / 1365 / 1440 / 1920 px, also with an artificially taller header. |
| `responsive.spec.cjs` | EN LTR / AR RTL at 320 / 390 / 1365 px: direction, no horizontal overflow, long Latin and Arabic names, mixed-direction prices; core flows once in Arabic; screenshots. |

## Pinned today, changed on purpose later

These assert what production does now. A later phase that changes them must update the assertion in the same PR:

- A new product is created `ACTIVE` / `AVAILABLE` at `0.00` (`create.spec.cjs`) — Phase 6B-1 / 6B-4 (INACTIVE-first).
- ~~Returning from the editor restores the category the product belongs to~~ — **done by Phase 6A-4**: Back returns to the Menu / Category or All products, search and filters the user came from; a direct editor link without context still returns to the product's own Category (`list.spec.cjs` is unchanged and still passes).

## Changed by Phase 6A-1 (editor save), on purpose

Four 6A-0 assertions described behaviour 6A-1 replaces. Each keeps its outcome assertions and was changed minimally in `editor.spec.cjs`:

- *selling out in the editor*: used to assert the generic write merely did not carry `availability`; now asserts there is **no** generic write at all.
- *a category deleted while editing* / *a permission refusal on save*: used to click Save on an untouched form; a Save with nothing changed no longer sends a request, so each now changes the price first.
- *the product price follows the cheapest size*: used to assert Save re-sent `basePrice`; the Backend already stored the derived price when the size was written, so Save now reports "No changes to save" and a later Save sends only what changed.

## Changed by Phase 6A-2 (list states and copy), on purpose

Only assertions whose behaviour 6A-2 replaces were changed:

- *view-only member*: used to assert **disabled switches**; now asserts **no switch at all**, a static status indicator per row, and the read-only note (`permissions.spec.cjs`). "Clicking a disabled switch sends nothing" became "there is no switch, and tapping the static status sends nothing".
- *hidden product*: used to look for the generic "Inactive" badge; now looks for "Hidden from guest menu" (`list.spec.cjs`, `availability.spec.cjs`). The availability wording assertions (`menu.badge.*`) now point at the list's own keys (`menu.products.state.*`).
- `helpers.cjs` `rows` now selects `li[data-product-row]` instead of "a list item that contains a switch" (a read-only row has no switch).
- The 6A-0 note that tap-target sizes were "deliberately not asserted" in `responsive.spec.cjs` now refers to the editor only.

## Changed by Phase 6A-4 (menu context in the URL), on purpose

Only two assertions changed, both pinning the exact `href` of the **Add Product** link, which now also carries the way back (`list-states.spec.cjs`: All products, `…/products/new?menu=<id>&category=all`; `states.spec.cjs`: a Category, `…/products/new?categoryId=<id>&menu=<id>&category=<id>`). The product-category target (`categoryId`, absent from All products) is asserted exactly as before. No other existing assertion changed.

## Changed by Phase 6A-6 (first-use guidance and secondary actions), on purpose

Only assertions whose behaviour 6A-6 replaces were changed:

- *a menu without categories* (`states.spec.cjs`): used to assert the product panel only said "Select a Category" and offered nothing; it now asserts the **actionable guidance** state (title, hint, Create Category action, Add Product visible as a button) for a manager, and keeps the plain explanation with **no** action for a read-only member.
- *Start Fresh* (`permissions.spec.cjs`): it is no longer a button on the daily surface. The read-only matrix now also asserts there is **no Manage menu**, and the full-authority test asserts Start Fresh is absent until the Manage menu is opened, then present as a menu item.
- No other existing assertion changed: URL context (`menu-context-url.spec.cjs`), filters, availability locks, safe saves and the 6A-5 editor behaviour are untouched.

## Changed by Phase 6A-7 (reorder safety and list performance), on purpose

Only assertions whose behaviour 6A-7 replaces were changed:

- *a failed reorder tells the user and reloads the saved order* (`list.spec.cjs`): it stubbed a `409 ORDER_MISMATCH`
  and expected the generic "could not save the new order" text; an `ORDER_MISMATCH` now has its own message
  ("This list changed somewhere else — items may have been added, removed or reordered..."), and the generic text
  is for the other failures. The reload of the
  saved order is asserted exactly as before.
- The "All products" view no longer reads the Restaurant's Product catalogue again: it is served from the snapshot
  the rail's counts already read (`performance.spec.cjs` asserts one catalogue read per workspace visit). The
  Product list of a Category is unchanged.

## Changed by Phase 6A-8 (import review and image recovery), on purpose

No existing assertion was changed in the original PR (one was corrected in its stabilization, below). Two shared facts moved:

- `menu.image.savedWithoutSuggested` has new wording (the image is now *still selected*; Save retries it). Specs read the string from the messages, so `safe-save.spec.cjs` ("a failed assignment still confirms the fields that were saved...") passes unchanged.
- Stabilization of the same PR: one 6A-8 assertion was corrected (`image-assign-recovery.spec.cjs`, *when the Backend cannot be read either...*): it expected a second `PUT` after a committed assignment whose recovery read failed. The next Save now reads the Backend first, finds the chosen image and sends **no** second `PUT`. No other existing assertion changed.
- The stub's image assignment now enforces the Backend's precondition (`expectedCurrentImageAssetPath` must equal the stored image, else `409 FOOD_IMAGE_SELECTION_CHANGED`), so a retry after a lost success behaves like the real Backend.

## Not asserted (known gaps, owned by later PRs)

Asserting them would pin a defect or block its fix.

- Retrying a create after an *uncertain* failure resubmits and can duplicate (no idempotency) — 6B.
- Tap-target sizes of the editor and sticky Save placement on phones — 6A-5 (the list's tap targets and the per-row availability lock are asserted since 6A-2).
- Browser Back / Forward inside the app while work is unsaved (the App Router cannot veto a history traversal) — not intercepted; only unload and link clicks are.
- Real concurrency control: two people editing the *same* field still last-write-wins — Phase 6B.
- Reorder overlap and `ORDER_MISMATCH` handling beyond "reload and tell the user" — done by Phase 6A-7
  (`reorder.spec.cjs`). What is still not asserted: two people reordering the *same* list at the same time — the
  Backend answers `ORDER_MISMATCH`, which is now explained and reloaded, but the Backend still has no ordering
  version to merge two writers.

## Stub specifics worth knowing

- Next's dev server runs each load effect twice; a one-shot `fail(..., { times: 1 })` is consumed by the discarded first
  request. Use a persistent rule and `clearRules()` before the retry.
- Every rule matches the request path; the optional `{ query }` regexp also tests the query string (`{ query: /categoryId=/ }`
  selects the per-Category Product reads and leaves the whole-catalogue read alone). `hold(...).failOnRelease = { status, code }`
  answers the parked requests with that error on `release()` (a write that was in flight when it failed).
- `GET /categories` answers in `displayOrder` order, like the Backend's list.
- `fail(...)` answers an error and applies **no** write. `hold(...)` parks a request and processes it on `release()`.
- The image-suggestion lookup is a `POST` but a read; the specs exclude it when counting persisted writes.
- `delayResponse(...)` processes the first matching request at once and answers it only on `release()` (a slow network); `hold(...)` instead processes it at release time. A *stale answer* needs the former.

## Mutation check (recorded 2026-12-02, against `e888615a`)

To show the assertions bite, one behaviour at a time was broken in `apps/web/src`, the matching spec file was run, and the
source was restored (`git status` afterwards: no change under `apps/web/src`).

| Mutation (temporary) | Spec run | Result |
| --- | --- | --- |
| `ProductList.tsx`: the sold-out switch sends the inverted value | `availability.spec.cjs` | 6 of 9 failed |
| `capabilities.ts`: `canManageMenu` ignores `allBranches` | `permissions.spec.cjs` | 3 of 18 failed (Branch-scoped read-only, import gating, editor-route guard) |
| `ProductEditor.tsx`: the size-failure recovery param is no longer set after a partial create | `create.spec.cjs` | 2 of 18 failed |
| `ProductEditor.tsx`: the saved price goes through `String(Number(price))` instead of the exact string | `editor.spec.cjs` | 4 of 27 failed |

Re-run it any time: apply the one-line change, run the spec file, revert.

## Mutation check for Phase 6A-1 (recorded 2026-12-02)

Each defect was reintroduced in `apps/web/src` one at a time, the matching tests were run (`node --test` for the pure
module, `safe-save.spec.cjs -g <area>` for the browser), and the source was restored.

| Defect reintroduced | Caught by |
| --- | --- |
| availability written whenever the form differs from the server (the original revert bug) | 10 unit + 5 browser failures |
| every field written on every save | 11 unit + 2 browser |
| money compared as a literal string | 2 unit + 1 browser |
| declining the leave confirm still lets the click through | 1 browser |
| the synchronous submit lock ignored | 1 browser |
| a create that finishes after the user left still redirects | 1 browser |
| a failed availability write dropped from the form | 2 unit + 2 browser |
| unsaved language drafts not counted as unsaved work | 2 browser |

## Mutation check for the 6A-1 review fixes (recorded 2026-12-02, Node 24.23.0)

Each defect was reintroduced in `apps/web/src` one at a time, `safe-save.spec.cjs -g "size writes|confirmed server image"` was run, and the source was restored byte for byte.

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| the product answer's price is not replaced by the size-confirmed price | 1 failure (delayed answer overwrites the size-derived price) |
| Save does not wait for a running size write | 3 failures (running write, delete + reload, failed write + reload) |
| the reload that follows a failed write / delete is not part of the size write | 2 failures (delete + reload, failed write + reload) |
| a confirmed `null` image falls back to the older path | 2 failures (removed elsewhere, staged choice) |

Second review round: the size-derived price is now applied against the latest confirmed state when the save is *applied* (after its availability / image writes), and only when a size write confirmed a different price during the save (`sizePriceConfirmedDuring`); otherwise the answers stand, so a fresh server price is never replaced by an older loaded size snapshot. Five more browser regressions plus two unit tests.

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| the local size price overrides unconditionally (even with no newer size confirmation) | 1 failure (fresh server price replaced by the older loaded snapshot) |
| the size price is read when the save starts instead of when it is applied | 4 failures (generic + availability, availability only, staged image, delayed answer) |

Known limitation: the Save wait covers size writes and the reload that follows them. A size write started *after* a header Save has begun is not queued behind it (it stays immediate); the stale-answer rule above covers that overlap.

## Mutation check for Phase 6A-2 (recorded 2026-12-02, Node 24.23.0)

Each defect was reintroduced in `apps/web/src` one at a time, the matching `list-states` / `permissions` tests were run, and the source was restored byte for byte.

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| the list switch is not the 44px `touch` variant | 6 failures (every touch-target check at 320 / 390 / 768, LTR and RTL) |
| the two-line name clamp is removed | 6 failures (long Latin / Arabic / unbroken names) |
| a read-only member gets a disabled switch again | 13 failures (view-only, Branch-scoped, empty list, long-name layouts, permissions matrix) |
| the availability lock is global (`pendingIds.size > 0`) | 1 failure (slow write on one product freezes the others) |
| the confirmed value is not patched into the list before the refresh | 1 failure (confirmed state flashes back) |
| the All-products view has no reorder explanation | 2 failures |
| the no-match state has no Clear filters | 3 failures |

### Review fix: availability writes are owned by the workspace (recorded 2026-12-02, Node 24.23.0)

`ProductList` is keyed by the selected Category, so it remounts on every navigation; its own lock was lost while a write was still running. The lock, the per-product error and the confirmation now live in `MenuWorkspace` (which stays mounted), and a confirmed value is reconciled against the scope that is on screen at that moment.

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| the pending set is not shared with the remounted list (lock lost on navigation) | 4 failures |
| no list reload after the confirmation (an older list response can win) | 1 failure |
| no workspace-level duplicate-write guard | 1 failure (two taps in one tick) |

Chromium may coalesce identical in-flight GETs, so the late-response test asserts the final state rather than the order the browser delivered the two list requests in.

## Mutation check for Phase 6A-3 (recorded 2026-12-02, Node 24.23.0)

Each defect was reintroduced one at a time, the matching `daily-operations` tests were run, and the source was restored byte for byte.

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| counts are still shown after a failed list load | 1 failure (stale counts) |
| hidden and sold-out are merged into one count | 4 failures |
| a chip keeps the search / the other filter | 1 failure |
| the strip shows with nothing to act on | 1 failure |
| counts are taken from the filtered rows instead of the loaded scope | 2 failures |
| the chip is below 44px | 6 failures (320 / 390 / 768, LTR and RTL) |
| the strip is hidden for read-only members | 2 failures |
| a confirmed write is not reflected until the refresh returns | 1 failure |

The "no counts while loading" rule holds by structure (the strip only renders for a loaded list); the test asserts it, and `daily-operations.test.mjs` covers the derivation (`null` products or a failed load -> no counts).
## Mutation check for Phase 6A-7 (recorded 2026-12-06, Node 24.15.0)

Each defect was reintroduced in `apps/web/src` one at a time, the matching spec was run, and the source was restored
byte for byte (checked with `diff -q`).

| Defect reintroduced | Caught by (browser) |
| --- | --- |
| the reorder lock is removed (`begin` always returns a write) | 1 failure (the controls wait while the order is saved) |
| `ORDER_MISMATCH` falls back to the generic message | 2 failures (the Product list and the Category rail) |
| a move made during a write is sent at once instead of being queued | 1 failure (the second write overlaps the first) |
| a write whose list the User left is not marked stale | 1 failure (the failure of a left list comes back) |
| the catalogue snapshot is gone (the whole catalogue is read on every navigation) | 3 failures (the request pattern) |

Stabilization of the same PR: the seven *reorder reconciliation* tests were also run against the source of the
previously reviewed head (`699edf32`, restored byte for byte afterwards): **7 of 7 failed** there. The five
*membership and Category order* tests were run the same way against `d05a5bc2` (`MenuWorkspace.tsx` and the message
file restored afterwards, checked with `cmp`): **5 of 5 failed** there.


## Mutation check for Phase 6A-4 (recorded 2026-12-03, Node 24.15.0)

Each defect was reintroduced one at a time, the matching tests were run (the unit file for `U*`, the whole `menu-context-url.spec.cjs` for `B*`), and the source was restored byte for byte (checked by checksum).

| Defect reintroduced | Caught by |
| --- | --- |
| a repeated parameter: the first value wins | unit, 1 failure |
| a Category of another Menu is accepted | unit, 1 failure |
| the All-products sentinel is written into the URL | unit, 3 failures |
| an unknown `status` value is passed through | unit, 1 failure |
| the editor's Back link ignores the carried Menu / Category | browser, 3 failures |
| the post-create landing drops the context | browser, 3 failures |
| the editor link drops the search and filters | browser, 6 failures |
| a different Category keeps the previous filters | browser, 4 failures |
| restoring the URL resets the restored filters | browser, 19 failures |
| the mirror pushes history entries instead of replacing | browser, 1 failure (history length) |
| an unknown Menu keeps its Category hint | browser, 1 failure |
| the editor trusts the URL ids without checking the catalogue | browser, 1 failure |
| the editor reads legacy `menuId` / `categoryId` as a return context | browser, 1 failure |
| a stale list response is applied after the user moved on | browser, 1 failure (**only after the race test was strengthened**: the first version released the held requests oldest-first, so the stale response arrived first and the mutation survived; it now answers newest-first so the stale one lands last) |
| the edit link does not flush the URL before leaving | browser, 4 failures |
| the Category from the URL is not restored | browser, 12 failures |
| the mirror never writes the filters | browser, 12 failures |
