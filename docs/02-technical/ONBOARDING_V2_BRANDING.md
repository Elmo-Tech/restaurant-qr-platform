# Onboarding V2 — Restaurant Branding (logo and cover)

**Status:** implemented on branch `onboarding-v2-branding` (workstream B of the Onboarding V2 PR). Requirement: add logo and
cover/banner preparation to the onboarding wizard with upload, preview, replacement and removal, staged securely before
the restaurant exists and attached during provisioning.

Code: `apps/api/src/platform/onboarding/onboarding-branding*.ts`, migration
`apps/api/prisma/migrations/20261203100000_onboarding_branding_assets`, console step
`apps/platform/src/app/(console)/onboarding/[caseId]/BrandingStep.tsx`, client hints
`apps/platform/src/lib/onboarding-branding.ts`, messages `apps/platform/src/lib/i18n/onboarding-v2-branding.ts`.

The step is **optional**: it never gates review or provisioning, and a DEMO case (short path) has no branding.

---

## 1. Contract

All routes are under `/api/v1/platform/onboarding-cases/:caseId/branding/:kind` where `:kind` is `logo` or `cover`
(anything else: `404 ONBOARDING_BRANDING_NOT_FOUND`). Same guards as the case controller: `PlatformCsrfGuard` (foreign or
missing Origin on an unsafe request → `403 CSRF_VALIDATION_FAILED`), `PlatformAuthGuard` (`401 UNAUTHENTICATED`). The
client never sends a path, URL or file name that the server uses.

| Method | Path | Input | Success |
|---|---|---|---|
| POST | `/:caseId/branding/:kind` | multipart: `revision` (field), `image` (one file) | `200 { data: CaseView }` (revision + 1) — stages, or atomically replaces, the asset |
| DELETE | `/:caseId/branding/:kind` | JSON `{ revision }` | `200 { data: CaseView }` (revision + 1) — removes the staged asset, or acknowledges an expired one |
| GET | `/:caseId/branding/:kind/preview` | — | `200` image bytes, `Content-Type` = stored type, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` |

Refusals reuse the onboarding envelope: `404 ONBOARDING_CASE_NOT_FOUND`, `409 ONBOARDING_REVISION_CONFLICT`
(`details.currentRevision`), `409 ONBOARDING_NOT_EDITABLE` (case not DRAFT / READY_FOR_REVIEW, or mode not REAL / TRIAL),
`409 ONBOARDING_INVALID_TRANSITION` (the asset is already attached to a restaurant), `404 ONBOARDING_BRANDING_NOT_FOUND`
(nothing of that kind to remove or preview). Upload validation errors are the Staff image codes: `IMAGE_REQUIRED`,
`INVALID_IMAGE_TYPE`, `IMAGE_TOO_LARGE`, `COVER_IMAGE_TOO_SMALL`, `COVER_IMAGE_INVALID_ASPECT_RATIO`,
`COVER_IMAGE_DIMENSIONS_TOO_LARGE`, plus `IMAGE_UNREADABLE` and `IMAGE_DIMENSIONS_TOO_LARGE` (all `400`).

**Case view additions (additive; no existing field changed):**

```jsonc
"branding": {
  "logo":  { "present": true, "contentType": "image/png", "bytes": 1234, "width": 320, "height": 240,
             "stagedAt": "…", "expiresAt": "…", "attached": false, "expired": false },
  "cover": { "present": false, "contentType": null, "bytes": null, "width": null, "height": null,
             "stagedAt": null, "expiresAt": null, "attached": false, "expired": false }
},
"brandingWarnings": ["ONBOARDING_BRANDING_LOGO_EXPIRED"]   // non-blocking; also COVER
```

The view never contains a storage key, a path, the asset id or the client file name. `problems` is unchanged.

**Provisioning:** the saga attaches staged assets right after the restaurant checkpoint (`MENU_SETUP`) and before the
menu publish. A failure records `lastErrorCode = ONBOARDING_BRANDING_ATTACH_FAILED` (status `FAILED`, retried through the
existing `/retry` route, no password needed again). `READY` is reached only after the attach step finished (or there was
nothing to attach).

**Audit** (`PlatformAuditService`, no bytes, paths, URLs or file names): `onboarding.branding_staged`
(`caseId, kind, contentType, bytes, width, height, replaced`), `onboarding.branding_removed` (`caseId, kind,
expiredMarker`), `onboarding.branding_attached` (`caseId, kind, outcome` = `APPLIED | OWNER_VALUE_EXISTS | EXPIRED`;
restaurant reference when one exists), `onboarding.branding_expired` (system actor, `caseId, kinds`).

---

## 2. Validation (AGENTS.md §89)

Reuses the Staff media rules (`apps/api/src/storage/image-file-validator.ts`, `image-dimensions.ts`) and adds a decode check:

- MIME whitelist `image/jpeg | image/png | image/webp` — **SVG is rejected** (by claimed type and by signature);
- file signature must match the claimed MIME; size ≤ 5 MB;
- dimensions read from the header; every image ≤ 6000 px per side and ≤ 40 MP; a cover must be a banner (≥ 800×300,
  aspect ratio 1.3–3.2, the same rules as the Staff cover upload);
- the image must really decode as a single frame of its claimed format (`sharp`, `failOn: error`, down-scaled), so a
  truncated or corrupted body behind a valid header is refused;
- names are server-generated: staged file `<assetId>.<ext>`, final path `/media/<assetId>.<ext>` (`assetId` = random UUID v4,
  `ext` from the validated MIME). The client file name and any client path are never read.

The console repeats type / size / dimension checks as hints only (`lib/onboarding-branding.ts`).

---

## 3. Storage and security

| Location | Content | Served? |
|---|---|---|
| `<UPLOAD_LOCAL_DIR>/.onboarding-staging/<assetId>.<ext>` (mode 0600, directory 0700) | staged, unattached bytes | **Never public.** Only the authenticated Platform preview endpoint reads it. |
| `<UPLOAD_LOCAL_DIR>/<assetId>.<ext>` → `/media/<assetId>.<ext>` | attached final copy (tenant media, same convention as Staff `saveImage`) | Public static `/media`, exactly like Staff logo/cover. |

- The staging directory is a dot-directory under the upload root: Express's static middleware ignores dot-files, so
  `/media/.onboarding-staging/…` answers `404` (verified). It lives on the same persistent volume as `/media`, so a
  container replacement keeps staged assets. A deployment that serves the uploads volume directly (not through the API)
  must keep denying dot-directories.
- Reads use `O_NOFOLLOW`, verify the stored size and SHA-256, and treat a mismatch as a missing file.
- Final-file deletion goes through `ImageStorageService.deleteImage`, which refuses while any tenant row still references
  the file (`food_library_tenant_cleanup_allowed`), so an attached file is never deleted by a cleanup.
- A staged byte is never reachable through another case: every query is scoped by `caseId`, asset ids never come from the
  client, and the attach step only reads the rows of the case being provisioned and writes only that case's restaurant.
- Concurrency: every action locks the case row (`SELECT … FOR UPDATE`), checks the revision and editability, bumps the
  revision and audits in the same transaction (same rules as menu import). The case lock is always taken before an asset
  row. Staged files are written before the transaction (new unique name; removed again if the transaction refuses).
  Publication is a bounded local-file operation under case and restaurant locks after the attach commit, to serialize
  against cancellation and owner replacement.

---

## 4. Data model

Table `onboarding_case_assets` (RLS enabled, `REVOKE ALL` from `PUBLIC` / `anon` / `authenticated`, never reachable from
Staff / Guest APIs). Columns: `id`, `case_id` (FK → `onboarding_cases`, `ON DELETE CASCADE`), `kind` (`LOGO | COVER`),
`status` (`STAGED | ATTACHED | DISCARDED`), `content_type`, `size_bytes`, `width`, `height`, `sha256`,
`staged_by_admin_id`, `staged_at`, `expires_at`, `attached_at`, `attached_restaurant_id`, `discarded_at`,
`discard_reason`, `files_cleaned_at`, timestamps. CHECK constraints keep the lifecycle columns consistent with `status`
and bound type / size / dimensions. A partial unique index on `(case_id, kind) WHERE status IN ('STAGED','ATTACHED')`
guarantees **one active asset per case and kind**.

### Lifecycle

| State | Entered by | Files | Leaves by |
|---|---|---|---|
| `STAGED` | upload (replaces any previous `STAGED` of that kind, atomically) | staged file | attach, replace, remove, expiry, cancel / delivery |
| `ATTACHED` | provisioning attach (restaurant had no value for that kind) | private recovery copy until public file is published and verified; then staged file removed (`files_cleaned_at`) | terminal |
| `DISCARDED` (`REPLACED`) | a newer upload | removed, then row deleted by the sweep | — |
| `DISCARDED` (`REMOVED`) | operator remove (or acknowledging an expiry marker) | removed, row deleted | — |
| `DISCARDED` (`EXPIRED`) | sweep, `expires_at` (7 days, like a staged menu import) passed **and the restaurant is not yet created** | removed; **row kept as a marker** so the case shows `expired` + a warning | new upload, acknowledge, case terminal, or 30 days |
| `DISCARDED` (`CASE_CANCELLED` / `CASE_DELIVERED`) | cancel, list removal (same transaction) or delivery; the sweep repeats it for a missed case | removed, row deleted | — |
| `DISCARDED` (`OWNER_VALUE_EXISTS`) | attach found a logo / cover already set on the restaurant | unused copy and staged file removed | — |

Editing is allowed only while the case is `DRAFT` / `READY_FOR_REVIEW` and REAL / TRIAL (`isEditable`).

---

## 5. Provisioning ATTACH (idempotent)

`OnboardingBrandingService.attach(caseId, provisioningKey)` runs after the restaurant checkpoint:

1. For each `STAGED` row: if it expired **before the restaurant was created** (`expires_at <= restaurantProvisionedAt`) it
   is given up as `EXPIRED` (provisioning proceeds, the case view keeps `expired`); an asset that was valid at that moment is
   never expired by later retries.
2. Read the staged file and verify size + SHA-256. An I/O error or missing / altered file fails the attach with
   `ONBOARDING_BRANDING_ATTACH_FAILED`; it is never silently discarded. The operator must restore the original verified bytes
   before retrying. If another runner already attached the row, the current runner finishes that committed attach instead.
3. **One transaction** (case lock → asset row lock → restaurant row lock): if the restaurant has no value for that kind, set
   `logoAssetPath` / `coverAssetPath` and mark the row `ATTACHED`; if it already has one, **never overwrite it** — mark
   `DISCARDED / OWNER_VALUE_EXISTS`. The audit row is written in the same transaction. No public copy exists before commit.
4. After commit, under the case and restaurant locks, verify the restaurant still references the attached path and publish the
   verified private bytes using a temp file and atomic rename. A concurrent owner replacement cannot publish an obsolete copy.
   Only after the public file is verified or published is the private recovery copy cleaned. A retry or sweep finishes any
   interrupted publication. `READY` waits for this step; a crash may temporarily leave a committed path without a file.

The database row is the source of truth; every interruption point is safe:

| Crash point | State left | Recovery |
|---|---|---|
| before attach commit | `STAGED`, staged file; no public file | retry attaches |
| after commit, before publication | `ATTACHED`, staged file; restaurant path exists but file is absent | retry or sweep publishes before deleting the private copy |
| after publication, before cleanup | `ATTACHED`, both copies exist | retry or sweep verifies the final copy, then removes the private copy |
| attach lost a race with a discard | no public copy has been written | cleanup removes the private copy |

---

## 6. Cleanup (hourly sweep, like the staged-menu sweep)

`OnboardingBrandingService.cleanup()` runs at API start and hourly (skipped when `NODE_ENV=test`; tests call it directly).
All steps are idempotent and safe across several API instances:

1. mark expired `STAGED` assets of cases without a restaurant (and not mid-`PROVISIONING`) as `EXPIRED` markers, bump the
   case revision, audit `onboarding.branding_expired`;
2. discard `STAGED` assets of `CANCELLED` / `DELIVERED` cases (safety net for the cancel / delivery hooks);
3. remove the files of every `DISCARDED` row (staged file + **unreferenced** final copy). For each `ATTACHED` row, finish
   interrupted publication if the restaurant still references it, then remove the staged copy and stamp `files_cleaned_at`;
4. delete cleaned history rows (EXPIRED markers stay until acknowledged, replaced, the case is terminal, or 30 days);
5. delete staging files that no live row owns (crash between file write and row commit, cascaded case) once older than 1 hour
   (grace period for an upload in flight), plus stale temp files. Files that are not named `<uuid>.<png|jpg|webp>` or
   `.tmp-<uuid>` are never touched.

List removal and delivery discard staged rows in the same transaction as the case change. Ordinary cancellation discards them
after the case update; the terminal-case sweep is its recovery path. None touches an `ATTACHED` asset.

---

## 7. Migration and rollback

`20261203100000_onboarding_branding_assets`: forward-only and additive (two enums + one table; no existing table, column or row
changed). RLS and `REVOKE` follow `20261128090000_onboarding_cases`.

Rollback (nothing else references the table):

```sql
DROP TABLE "onboarding_case_assets"; DROP TYPE "onboarding_asset_status"; DROP TYPE "onboarding_asset_kind";
```

Then remove `<UPLOAD_LOCAL_DIR>/.onboarding-staging` if desired. Files already attached to restaurants are ordinary
`/media/<uuid>.<ext>` files referenced by `restaurants.logo_asset_path` / `cover_asset_path` and stay valid. An older API build
ignores the table (the new routes simply do not exist). Take the usual database + uploads backups before deploying.

---

## 8. Tests

- Unit `apps/api/src/platform/onboarding/onboarding-branding.spec.ts` — kind / name helpers, SVG / signature / size /
  dimension / decode validation, view and warning rules (no paths in the view).
- Real-PostgreSQL e2e `apps/api/test/onboarding-branding.e2e-spec.ts` — auth + CSRF refusal, unknown kind, upload validation
  (SVG, wrong signature, oversized, truncated, cover dimensions, missing file), stage + private preview + headers + no path
  leakage in views / audit, atomic replace (and concurrent replace), remove, revision conflict, DEMO / cancelled /
  non-editable refusal, tenant isolation, expiry (view, sweep marker, re-upload, acknowledge), no expiry once provisioning
  started, cancel cleanup + safety-net sweep, orphan sweep, provisioning attach (logo + cover on the new restaurant, replay),
  failure before attach commit (no public file), failure after commit + retry, sweep recovery, a delayed attach racing
  cancellation and cleanup, missing file fails closed, owner replacement before publication, and expiry before provisioning.
- UI contract `tests/contract/onboarding-branding.spec.ts` — client hints mirror the server limits, error-code mapping, Arabic /
  English key parity.
- Regression: `onboarding-cases-http`, `onboarding-menu-writer`, `onboarding-import-grants*` e2e suites.

## 9. Limitations

- Staged bytes are not re-encoded (EXIF metadata is kept, as with the Staff upload).
- A final file orphaned by a crash **and** a later hard deletion of the case row (never done by the application) is not
  discoverable by the sweep; the staged file is.
- Local-disk storage has the same single-volume limits as the rest of V1 media (`ImageStorageService`).
- Publication holds an interactive transaction lock during local I/O. A stalled write that outlives the Prisma transaction
  timeout can finish after its locks are released; concurrent owner replacement could then leave an obsolete public file.
  This edge is not yet covered by the orphan sweep and remains a release blocker for the strong cleanup guarantee.
- A lost or altered staged file prevents READY. Recovery requires restoring the exact validated bytes; there is no operator
  re-upload flow once provisioning has created the restaurant.
