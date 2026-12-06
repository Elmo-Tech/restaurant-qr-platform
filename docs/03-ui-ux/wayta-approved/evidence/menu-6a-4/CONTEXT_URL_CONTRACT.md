# Phase 6A-4 — Menu context in the URL: contract and evidence

Status: **Draft PR, awaiting final review (not merged, not deployed).** Scope is 6A-4 only of the approved Phase 6 plan (`docs/05-future-proposals/PHASE_6_MENU_PRODUCTS_PLAN.md`). Frontend only: no backend, API, schema, dependency or unrelated change. 6A-5 is not started.

Source of intent: `MENU_PRODUCTS_APPROVED_UX.md`, Flow 1 step 5 — "Save and show reliable confirmation. Return to previous menu/category/search context when leaving."

## The contract

```text
/staff/restaurants/<restaurantId>/menu
  ?menu=<id>
  &category=<id | all>
  &q=<text>
  &status=<ACTIVE | INACTIVE>
  &availability=<AVAILABLE | SOLD_OUT>
```

| Parameter | Meaning | Absent means |
| --- | --- | --- |
| `menu` | The selected Menu | The primary Menu (first Menu if none is primary) — unchanged default |
| `category` | A Category **of that Menu**, or the literal `all` for the All products view | All products — unchanged default |
| `q` | Product search text; trimmed, control characters replaced by spaces, at most 100 characters | No search |
| `status` | Visibility filter (`ACTIVE` = visible, `INACTIVE` = hidden from the guest menu) | All statuses |
| `availability` | Availability filter (`AVAILABLE` / `SOLD_OUT`) | All availability |

- A plain `/menu` means "primary Menu, All products, no filters" exactly as before. Once selection settles, the mirror writes `menu=<primary>&category=all`; default search and filters are omitted.
- The in-memory All-products sentinel (`__all_products__`) never appears in a URL; the token is `all`.
- A `category` without a usable `menu` means nothing and is ignored.

### Every value is an entry hint, never authority

A value selects something only if **all** of these hold:

1. it is syntactically safe (ids: `[A-Za-z0-9_-]{1,64}`; filters: exactly one of the listed enum values, upper case; `q`: cleaned as above);
2. the parameter appears **exactly once** (a repeated parameter is ambiguous and ignored, never "first wins");
3. the id matches a Menu / Category that this Membership's own API calls returned (the Backend still authorizes every request; nothing in the URL grants access, and nothing in it is sent to the API except through the normal, already-authorized list calls).

Otherwise the value is ignored and the page uses its normal default:

| Input | Result |
| --- | --- |
| malformed id (`<script>`, `../x`, too long, empty) | ignored |
| unknown Menu | primary Menu; its `category` hint is dropped with it; filters still apply |
| deleted / unknown Category | the Menu stays, All products |
| Category of a different Menu (incompatible pair) | the Menu stays, All products — the Menu is never switched to match the Category |
| unknown or differently-cased filter value (`status=active`, `availability=1`) | "all" |
| repeated parameter | ignored |
| no Menus at all | the normal empty state; nothing is claimed in the URL |

### Legacy and compatibility

- The pre-6A-4 menu page accepted `?menuId=&categoryId=`. It still does, **only when the new parameter is absent** (a present but unusable `menu` is not rescued by `menuId`). The page rewrites the address bar to the new names once the selection settles.
- The Product editor routes keep their own `?categoryId=` (the default Category of a new product / the product's Category). The editor **never** reads `menuId` / `categoryId` as a return context, so every existing direct editor link behaves as before. With no context the Back link returns to the product's own Category, as before.
- Other query parameters on the menu page are left untouched by the mirror.

## How it works

| Piece | Behaviour |
| --- | --- |
| `lib/menu/menu-context-url.ts` | Pure: `parseMenuContext`, `resolveMenuContext` (full catalogue, used by the editor), `menuContextQuery`, `withMenuContext`, `menuPageHref`, `replaceMenuContextInSearch`. No React, no network. |
| Menu page (`MenuWorkspace`) | Reads the context **once** at mount (`useSearchParams`, stored in `useState`; never followed afterwards, so URL and state cannot loop). Menus and Categories are validated as they load, level by level, by the existing selection code. Then **mirrors** its state into the address bar with `history.replaceState` (debounced 250 ms): no history entry, no navigation, no re-render of the server page, no API request. Written only once the selection has settled (Menu with its Categories loaded and a Category / All chosen). |
| Search and filters | Lifted from `ProductList` to the workspace (the list remounts per Category) so the URL can mirror them. The Daily Operations Strip derives its pressed state from the same filters, so restored filters and chips cannot disagree. |
| Product list links | Edit and Add Product links are built from the in-memory state (not the URL), so they are exact even inside the debounce window; they also flush the URL before leaving so the browser's Back button restores the very latest state. Editor URL: `…/products/<id>?categoryId=<product category>&menu=…&category=…&q=…&status=…&availability=…`. |
| Editor | Parses the context from its URL and validates it against the Menus and Categories it already loads. **Back to Menu** returns to it; the post-create redirect to the persisted edit route carries it; saving in place keeps it. An unknown, deleted or mismatched id is dropped from the Back link (filters are kept). When the product cannot be loaded, Back still carries the (unvalidated) context; the menu page validates it again. |

### Why the page reads the URL on the client (a deliberate deviation from the plan's wording)

The plan says "read once on the server page". The page now mirrors its state with `replaceState`; a prop frozen at the server request would be the URL of the *original* request, and the browser's Back button (which restores the cached page of that history entry) would bring back that stale copy instead of the context the user left. `useSearchParams` reads the entry's current URL. The validation rules and the "entry hint, read once" semantics are unchanged; the server page no longer takes `searchParams`. (`useSearchParams` in a dynamic Staff route needs no Suspense; the page was already dynamic through its session check.)

### Filter reset (unchanged behaviour, now explicit)

A different Menu or a different Category starts with a clean search and both filters, exactly as the keyed list did; selecting the **same** Category again changes nothing. Restoring a URL is not a navigation: while the context from the URL is being applied (until the first successful Category load or the user acts), the Menu / Category selections that restore it do not reset the restored filters. The URL follows: the cleared parameters disappear.

## Preserved

- 6A-1: the editor's unsaved-change guard (unload prompt and in-link confirm) is unchanged; the Back link is the same anchor with a different `href`, so a dirty editor still asks first; the post-create redirect is programmatic and not blocked.
- 6A-2: availability locks stay owned by the workspace; rewriting the URL does not remount the list or touch a pending write.
- 6A-3: the strip's counts and chips are unchanged; its pressed state follows restored filters.
- Race safety: no new request exists. The stale-response guards (`*RequestRef`, selected-id refs) are untouched; the restore path goes through the same `selectMenu` / `selectCategory` functions.
- Tenant isolation, permissions, Branch scope, Arabic RTL and English LTR: no authorization logic changed; the URL carries only Menu / Category / Product-list state of the restaurant already in the path.

## Known limitations (accepted for 6A-4)

- Browser Back / Forward **within** the menu page does not step through categories or filters: the URL mirror uses `replaceState` on purpose (no excess history entries). Back from the editor does restore the context.
- Back returns to **where the user was**, not to where the product ended up: if the user moved the product to another Category in the editor, Back still opens the original scope (which may no longer list it).
- Search typed less than 250 ms before closing the tab is not in the URL.
- Search input is limited to 100 characters; a pasted URL `q` longer than 100 characters is truncated.
- The mirror also writes the default selection (`menu=<primary>&category=all`) after a plain `/menu` load, so a reload is deterministic. This changes the address bar only, never the behaviour.

## Evidence

Run on Node 24.15.0 against `main` at `32d64930ceec9d079d1650add524cec92c67b439` plus this change:

- Unit: `menu-context-url.test.mjs` 22 tests; with the three existing menu unit files, 49 of 49 pass (`node --experimental-strip-types --test`, as CI runs them).
- Browser: full menu-m0 **327 of 327 passed** (279 existing + 48 new in `menu-context-url.spec.cjs`). Two existing assertions were changed on purpose (the exact `href` of Add Product now carries the context; see the menu-m0 README).
- Mutation checks: 17 defects reintroduced one at a time (4 unit, 13 browser), each caught; recorded in the menu-m0 README, including one that first survived and led to a stronger race test.
- `npm run typecheck` (web) clean; CI's Staff Web lint step 0 errors (one pre-existing warning in `InternationalPhoneField.tsx`); `git diff --check` clean.
- Not claimed: physical device, real page zoom, screen reader, a real Backend or database (the browser suite uses the in-process stub), and the other CI jobs, which run on the PR.
