# Onboarding V2 — Menu Workspace & Food Image Library (API contract)

Status: contract (workstream D-API). The console UI (`menu-ui`) builds against this document. Anything marked
**(later)** may still change; everything else is fixed. Base URL for every route: `/api/v1`. All routes are
Platform-authorized (`PlatformAuthGuard`, `PlatformCsrfGuard`; same session/Origin rules as the rest of
`/platform/onboarding-cases`). No Restaurant Staff session or restaurant id is ever involved.

Error envelope (unchanged): `{ "error": { "code": "...", "message": "...", "problems"?: string[], "details"?: {} } }`.

## 1. Decisions

1. The staged menu stays ONE bounded JSON draft (`onboarding_cases.menu_draft`) saved through the **existing whole-draft
   `PATCH /platform/onboarding-cases/:caseId`**. No per-entity CRUD endpoints. The UI edits locally (search/filter are
   client-side; the draft is bounded) and PATCHes with the `revision` it read.
2. Draft items carry a **stable draft-local `key`** (menus, categories, products). Image attachment, selection and
   replacement confirmation are addressed by `key`, never by array index. Drafts stored before this change have no keys:
   the server derives them deterministically **on read** (never writes them back until the next PATCH).
3. Images are **references only**. The draft never stores a path or URL.
4. Uploading a staged image **does not touch the draft and does not need/bump `revision`** (bytes are independent of
   the draft's content). Attaching it is a normal draft PATCH (which invalidates import review exactly like any edit).
5. Selecting a food-library image is a draft PATCH too (`image: {source:'LIBRARY', imageId, revision}`), validated
   server-side (eligible + exact revision). Suggestions are only suggestions: nothing is ever auto-assigned.
6. Replacing an existing image requires an explicit confirmation inside the same PATCH (`confirmImageReplacements`).
7. Library selections are **revalidated at publish time** (not locked while the draft is only a draft). Once published,
   the product/category holds the shared `/media/<uuid>.<ext>` path exactly like a Staff assignment, so reference
   integrity and safe deletion protect it from then on.

## 2. Draft JSON shape

```jsonc
{
  "menus": [{
    "key": "m1",                       // optional on write; always present on read
    "translations": [{ "locale": "ar", "name": "…", "description": "…" }],
    "categories": [{
      "key": "c1",
      "translations": [{ "locale": "ar", "name": "…" }],
      "image": { "source": "STAGED", "imageId": "<uuid>" },          // optional, or null/absent = none
      "products": [{
        "key": "p1",
        "translations": [{ "locale": "ar", "name": "…", "description": "…" }],
        "price": "12.50",
        "image": { "source": "LIBRARY", "imageId": "<uuid>", "revision": 3 },
        "variants": [{ "translations": [...], "price": "10.00" }],
        "modifierGroups": [{ "translations": [...], "minSelections": 0, "maxSelections": 1,
                             "options": [{ "translations": [...], "price": "0.00" }] }]
      }]
    }]
  }]
}
```

- `key`: `^[A-Za-z0-9_-]{1,40}$`, unique across ALL menus/categories/products of the draft (one namespace). Duplicate or
  malformed → problem path `<entity>.key`. Client-generated keys (UUID or short ids) are kept as sent. Server-derived
  keys for entities without one: `m<i>`, `c<i>_<j>`, `p<i>_<j>_<k>` (positions at read time; suffixed `_2`, `_3`… on
  collision with an existing key). Keys of variants/groups/options do not exist.
- `image` (products and categories only):
  - `{ "source": "STAGED", "imageId": uuid }` — an image staged for THIS case (§3). Each staged image may be referenced by
    at most ONE slot of a draft (duplicate → `<entity>.image`).
  - `{ "source": "LIBRARY", "imageId": uuid, "revision": int>=0 }` — an eligible food-library image at exactly that revision.
  - `null` or absent = no image. Reads omit the field when there is none. Any other field/shape → `<entity>.image`.
- Menus have no image slot.
- Extra unknown fields are rejected (unchanged rule), without echoing them.

### Limits (unchanged + new)
menus 10 · categories 80 · products 800 · variants/product 32 · modifier groups/product 20 · options/group 32 ·
name 120 chars · description 500 chars · 6 000 entities · 512 KiB text. Staged images: see §3.

## 3. Endpoints

Prefix `/platform/onboarding-cases/:caseId`. Every route below: `404 ONBOARDING_CASE_NOT_FOUND` for an unknown /
non-uuid case; mutating routes (`POST /menu-images`, `DELETE /menu-images/:imageId`, `POST /menu-images/suggestions`,
`GET /menu-images/library`) additionally answer `409 ONBOARDING_NOT_EDITABLE` (`details.status`) when the case is not
editable or its mode is not REAL/TRIAL (DEMO is refused). `GET /menu-images` and the preview route need only the case.

### 3.1 `PATCH /platform/onboarding-cases/:caseId` (existing, extended)
Body gains optional `confirmImageReplacements: string[]` (≤ 100 keys). Existing fields unchanged
(`revision` required; `menuDraft` whole-draft).

- `409 ONBOARDING_REVISION_CONFLICT` `details.currentRevision` · `409 ONBOARDING_NOT_EDITABLE` (unchanged).
- `400 ONBOARDING_INPUT_INVALID` `problems:[path]` — shape problem (first failing path), incl. `…key`, `…image`,
  `…image.source|imageId|revision`.
- `400 ONBOARDING_MENU_IMAGE_INVALID` — shape is fine but a reference cannot be accepted. `problems: string[]` are
  entity-image paths (`menus[0].categories[1].products[2].image`); `details.reasons: [{ path, reason }]` with `reason`
  one of `NOT_FOUND` (staged id unknown, other case's, or expired), `LIBRARY_NOT_ELIGIBLE` (unknown / not published /
  archived / not approved), `LIBRARY_REVISION_CHANGED`.
- `409 ONBOARDING_MENU_IMAGE_REPLACE_UNCONFIRMED` `details.keys:[string]` — a slot that had image X (saved draft, matched by
  `key`) now has a different non-null image and its key is not in `confirmImageReplacements`. Resend with the keys
  confirmed. Adding an image to an empty slot, keeping it, or setting it to null/absent never needs confirmation.
  (Removing then adding in one PATCH is a replacement.)
- A successful PATCH that references staged images extends their expiry (sliding, §5).
- On success `data` is the case view; `data.menuDraft` includes keys (derived when missing) and image refs.

### 3.2 `POST /menu-images` — stage an operator upload
`multipart/form-data`, one file field **`image`**. No `revision`. `201`:
```json
{ "data": { "id": "<uuid>", "mimeType": "image/png", "sizeBytes": 12345, "width": 800, "height": 600,
            "expiresAt": "ISO", "previewPath": "/platform/onboarding-cases/<case>/menu-images/<id>/preview" } }
```
Errors (same validation and codes as the Staff product/category image upload): `400 IMAGE_REQUIRED`,
`400 INVALID_IMAGE_TYPE` (JPEG/PNG/WebP only, magic bytes must match the declared type, **SVG always rejected**),
`400 IMAGE_TOO_LARGE` (> 5 MiB), `400 IMAGE_UNREADABLE` (dimensions cannot be read), `400 IMAGE_DIMENSIONS_TOO_LARGE`
(> 6000 px on a side, new), `422 ONBOARDING_MENU_IMAGE_QUOTA` (60 images or 100 MiB staged for the case).

### 3.3 `GET /menu-images`
```json
{ "data": {
  "limits": { "maxBytes": 5242880, "mimeTypes": ["image/jpeg","image/png","image/webp"], "maxDimension": 6000,
              "maxImages": 60, "maxTotalBytes": 104857600, "retentionDays": 7 },
  "staged": [{ "id": "…", "mimeType": "…", "sizeBytes": 1, "width": 1, "height": 1, "expiresAt": "ISO",
               "previewPath": "…", "paths": ["menus[0].categories[0].products[1]"] }],
  "library": [{ "imageId": "…", "revision": 3, "status": "AVAILABLE|REVISION_CHANGED|UNAVAILABLE",
                "currentRevision": 4, "name": "…", "previewPath": "/platform/food-images/<id>/preview",
                "paths": ["…"] }] } }
```
`staged` = all non-expired staged images of the case (`paths` = entities of the SAVED draft that reference it; empty = unused).
`library` = one row per distinct library ref in the saved draft with its CURRENT status (`name`/`previewPath`/
`currentRevision` omitted when UNAVAILABLE). The UI should show a blocking warning for anything not AVAILABLE;
publication would be refused (§4).

### 3.4 `GET /menu-images/:imageId/preview`
Authenticated; streams the staged bytes with the stored MIME type, `Cache-Control: private, no-store`,
`X-Content-Type-Options: nosniff`. Fetch with credentials and make an object URL. `404 ONBOARDING_MENU_IMAGE_NOT_FOUND`
for unknown, expired or another case's image.

### 3.5 `DELETE /menu-images/:imageId`
`200 { data: { removed: true } }`, idempotent for an already-gone id of this case. `409 ONBOARDING_MENU_IMAGE_IN_USE`
(`details.paths`) when the SAVED draft still references it: first PATCH the draft to drop/replace the reference.
"Replace" = upload a new image, PATCH the slot to it with the key confirmed, delete the old one. "Remove" = PATCH the
slot to `null`, then delete the staged image (unused staged images are also swept, §5).

### 3.6 `POST /menu-images/suggestions` — food-library suggestions
Body: `{ "rows": [{ "rowId": "string≤64", "kind": "PRODUCT|CATEGORY", "names": [string≤500; 1..5],
"descriptions"?: [string≤2000; ≤5], "categoryNames"?: [string≤500; ≤5] }] }` (1..50 rows; ids are the UI's own, e.g.
the draft `key`). Names are the draft's names in the case's active locales (same language handling as Staff).
`200`:
```json
{ "data": { "rows": [{ "rowId": "…", "candidates": [
  { "imageId": "<uuid>", "revision": 3, "name": "Fattoush", "previewPath": "/platform/food-images/<id>/preview" } ] }] } }
```
Same matcher, same eligibility filter (published, approved, taxonomy-managed, tagged), integrity-verified files as Staff
suggestions. **No `assetPath`, no `contextKey`.** `400 ONBOARDING_INPUT_INVALID` on bad bodies; `503
FOOD_IMAGE_MATCHING_UNAVAILABLE` if the catalog exceeds its safety bound.

### 3.7 `GET /menu-images/library?query=&limit=&offset=`
Browse eligible library images (same eligibility filter). `limit` 1..48 (default 24), `offset` ≥ 0, `query` ≤ 100 chars
(matches the image name AR/EN/IT labels, case-insensitive).
`200 { data: { items: [{ imageId, revision, name, previewPath }], total } }`.

**Selecting** a library image = PATCH the draft with `image: { source: 'LIBRARY', imageId, revision }` using the
`revision` from the candidate / browse row. (There is no separate PUT.)

## 4. Publication (provisioning) behaviour

The writer validates inside the menu transaction and before writing:
1. every STAGED ref must exist, belong to this case and be unexpired, and its bytes pass an integrity (sha-256) check;
2. every LIBRARY ref must still be eligible AT THE SAME revision, with intact bytes.
Otherwise publication is refused (nothing written) with code **`ONBOARDING_MENU_IMAGE_UNAVAILABLE`** and
`problems: ["menus[0].categories[1].products[2].image", …]` (entity paths). Nothing is dropped or substituted.
The committed menu stores deterministic `/media/<stagedImageId>.<ext>` paths without exposing staged bytes before commit.
After commit, `finalizePublished` uses **publish-then-confirm**, with the publication write / link outside database transactions and locks (other validation and cleanup paths still perform file I/O under locks; see the deployment runbook):

1. a short transaction decides which staged rows the restaurant's products / categories still reference;
2. outside any lock, each such file is promoted (atomic hard link into the media volume, then fingerprint check; this
   requires hard-link support, i.e. staging and `/media` on the same filesystem);
3. a short transaction re-checks the references under their row locks. A row the restaurant **no longer** references
   (Staff replaced or removed the image while the promotion was in flight, or an earlier interrupted run had already
   promoted it) has its public file retired after the commit (`ImageStorageService.deleteImage`, which refuses while
   anything still references the file); every row seen by the run is then deleted.

The previous design promoted inside the transaction. A link / verification that outlived the 45 s transaction timeout
could land after Staff's replacement (whose own delete of the old file is a no-op while the file does not yet exist) and
leave an **orphan public file that no sweep owned** (reproduced by the regression tests, which fail on that design).
Before promotion the service atomically creates a private durable receipt containing the server-generated identity and
fingerprint. Receipts are retained independently of staging rows and case deletion. A later hourly sweep revisits every
receipt and retries cleanup with fingerprint verification and the all-reference ownership guard. Thus a crash after row
deletion or an arbitrarily delayed concurrent writer remains discoverable; no grace period is used as a publication bound.
Cleanup fails closed on fingerprint mismatch or I/O failure and needs an operationally healthy shared volume and database.
An unreferenced staged upload is never made public. A failure leaves the committed menu and the staging rows for retry,
reports `ONBOARDING_MENU_IMAGE_UNAVAILABLE` and prevents the saga from marking the case READY.
Until recovery a committed image URL can temporarily return 404; staging itself is never public.
Library images are assigned by the same authorized shared-path assignment as Staff.
Existing menu-publication problem paths for the rest of the draft are the writer's current ones (translations/locale/
price/…); the image problems always end in `.image`.

## 4.1 Recovery of unavailable images (explicit operator decision)

**Before publication** (`FAILED`, tenant exists, `menuPublishedAt` null — `menuRecoverable`): a staged image whose bytes
are lost refuses publication with its entity path (nothing written). The operator uploads a replacement (§3.2) and
PATCHes the slot to it (replacement key confirmed), or PATCHes the slot to `null` (omission); then the unchanged
`/retry`. Covered by "before publication: lost staged bytes are replaced or omitted through the draft".

Before any omission or replacement, verify the correct shared uploads volume is mounted (runbook §6). A missing upload
root or staging directory returns `503 ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE`; directory existence cannot prove that
the correct volume is mounted.

**After publication** (`FAILED` with `ONBOARDING_MENU_IMAGE_UNAVAILABLE`, `menuPublishedAt` set — view field
`menuImagesRecoverable`): the committed menu references an image that can no longer be made public, so retry alone can
never reach READY. The case details and the committed menu stay uneditable (`PATCH` → `409 ONBOARDING_NOT_EDITABLE`); only
the image routes open (upload, list, preview, delete). `GET /menu-images` adds `unavailable: true` to a staged image whose
private **and** public copy fail verification (only after publication). The decision is one route:

`POST /platform/onboarding-cases/:caseId/menu-images/:imageId/resolve` — body `{ revision, action: "OMIT" | "REPLACE",
replacementImageId? }` (replacement = a fresh, unexpired, verified upload **of the same case**, staged while the case is
in published-image recovery). Each replacement is one-use: the transaction consumes its `recovery_only` marker. An older
staged identity may already have been public and under cleanup, and cannot safely be reassigned.

- Refusals (nothing changes): `409 ONBOARDING_REVISION_CONFLICT`; `409 ONBOARDING_NOT_EDITABLE` (not in the recovery
  state); `404 ONBOARDING_MENU_IMAGE_NOT_FOUND` (unknown or another case's image); `409 ONBOARDING_MENU_IMAGE_AVAILABLE`
  (still available: just retry); `422 ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID`.
- In one transaction under the case lock and revision fence: products / categories **of this case's restaurant** whose
  image still equals the lost file are set to the replacement path (`REPLACE`) or `null` (`OMIT`) — compare-and-set, so an
  image Staff set meanwhile is never overwritten; the lost row is deleted; revision +1; audit
  `onboarding.menu_image_recovered` (`caseId, imageId, action, replacementImageId?, products, categories`; no path or name).
  Afterwards the unreferenced leftover files are removed. Status stays `FAILED`.
- The ordinary `/retry` (same provisioning key) then runs `finalizePublished`, which promotes the replacement and
  deletes the rows, and the case reaches READY on the original tenant. Idempotent: a replay of the decision is a stale
  revision, a second `/retry` is a replay.

Tests: `onboarding-menu-workspace.e2e-spec.ts` (race, crash-after-link, OMIT, REPLACE, CAS with Staff change, refusals)
and `onboarding-v2-journey.e2e-spec.ts` ("an unavailable menu image after publication is replaced …").

## 5. Security, retention and operations

- Bytes live in a private staging directory (`<UPLOAD_LOCAL_DIR>/.onboarding-staging/`, dot-directory: never served by
  the `/media` static route), file names are server generated UUIDs; only metadata and sha-256 in the database.
- Expiry: 7 days from upload, extended (sliding) on a PATCH that keeps referencing the image. Expired images are
  treated as non-existent (refused at PATCH and publish) and swept hourly together with: images of cancelled / delivered /
  archived-removed cases, unreferenced images older than 24 h, orphan rows without files and orphan files without rows.
- Audit entries never contain bytes, file names or paths: only case id, image id, sizes/counts.
- Responses never contain storage paths; previews are authenticated Platform streams.

## 6. Migration and rollback

`20261203130000_onboarding_menu_workspace`: forward-only and additive — one table `onboarding_case_menu_images` (indexes,
CHECKs, FK `ON DELETE CASCADE`, and a one-use `recovery_only` flag for fresh replacement uploads), **RLS enabled and `REVOKE ALL` from `PUBLIC` / `anon` / `authenticated`** like every
other onboarding table (found missing by the upgrade rehearsal and fixed in this still-unmerged migration). No enum, no
existing object touched. Rehearsed by `onboarding-v2-migration.e2e-spec.ts` (see the deployment runbook).

The following is the menu DDL only, **not a complete or standalone rollback**. Use the single transactional procedure in the deployment runbook §5 (staged files stay under `.onboarding-staging`):

```sql
DROP TABLE "onboarding_case_menu_images";
```

The runbook includes the required `_prisma_migrations` deletion in the same transaction (`migrate resolve --rolled-back` refuses with `P3012`).
Dropping the table discards unpublished staged-image rows; never do it while a case has `menu_published_at` set and rows
left (committed `/media/<id>` references would stay unpromoted).
