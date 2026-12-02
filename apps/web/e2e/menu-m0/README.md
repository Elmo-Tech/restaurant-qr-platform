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
| `stub-api.cjs` | The in-memory API: menus, categories, products, sizes, translations, availability, reorder, image, suggestions; `fail` / `hold` / `after` controls and call recording. |
| `helpers.cjs` | Reads the shipped EN/AR strings from `src/lib/i18n/messages` (so wording changes fail loudly), stub lifecycle, selectors. |
| `list.spec.cjs` | Product listing, category / menu context, search, status and availability filters, open-in-editor and Back, reorder (and when it is withheld). |
| `availability.spec.cjs` | The one-tap sold-out switch: in-flight state, server-confirmed state, failure restore, INACTIVE vs SOLD_OUT, keyboard. |
| `editor.spec.cjs` | Editing: single price, size (variant) pricing, name / description, category, status, availability, discount, validation, save failure and recovery. |
| `create.spec.cjs` | Create & Continue, redirect to the persisted edit route, **partial-create recovery** (translation / image / size failures) with no duplicate create, staged Smart Image Matching choice. |
| `permissions.spec.cjs` | `menu.view` only, Branch-scoped `menu.manage`, full scope, Menu Import entry gating, editor-route guards, suspended / unauthenticated / session-error, mid-session permission loss. |
| `states.spec.cjs` | No menu, no category, no products, no match, loading, API failure + Retry, offline. |
| `responsive.spec.cjs` | EN LTR / AR RTL at 320 / 390 / 1365 px: direction, no horizontal overflow, long Latin and Arabic names, mixed-direction prices; core flows once in Arabic; screenshots. |

## Pinned today, changed on purpose later

These assert what production does now. A later phase that changes them must update the assertion in the same PR:

- A new product is created `ACTIVE` / `AVAILABLE` at `0.00` (`create.spec.cjs`) — Phase 6B-1 / 6B-4 (INACTIVE-first).
- Returning from the editor restores the category the product belongs to (`list.spec.cjs`) — Phase 6A-4 extends this to the All view and filters.
- A view-only member has disabled switches and no edit pencil (`permissions.spec.cjs`) — Phase 6A-2 changes the presentation.

## Not asserted (known gaps, owned by later PRs)

Asserting them would pin a defect or block its fix.

- Saving an unrelated field can revert a concurrent sold-out toggle (stale `form.availability`) — 6A-1 adds its own e2e.
- Retrying a create after an *uncertain* failure resubmits and can duplicate (no idempotency) — 6B.
- Tap-target sizes, sticky Save placement on phones, per-row availability lock — 6A-2 / 6A-5.
- Reorder overlap and `ORDER_MISMATCH` handling beyond "reload and tell the user" — 6A-7.

## Stub specifics worth knowing

- Next's dev server runs each load effect twice; a one-shot `fail(..., { times: 1 })` is consumed by the discarded first
  request. Use a persistent rule and `clearRules()` before the retry.
- `fail(...)` answers an error and applies **no** write. `hold(...)` parks a request and processes it on `release()`.
- The image-suggestion lookup is a `POST` but a read; the specs exclude it when counting persisted writes.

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
