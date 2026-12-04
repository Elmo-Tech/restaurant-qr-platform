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
  row. Before writing a uniquely named staged branding or menu image, the uploader creates a private `.pending-<uuid>`
  marker on the shared staging volume. Both orphan sweepers check it before checking database ownership and unlinking;
  row cleanup also respects it. The marker is removed only after file I/O and a definite transaction result settle.
  An error, uncertain commit or crash can leave it permanently: no timeout or sweep removes it automatically. With all API
  writers and sweepers stopped, an operator must verify the corresponding rows in both `onboarding_case_assets` and
  `onboarding_case_menu_images`, preserve any owned file, and remove the marker only after confirming no writer can resume.
  Unowned files can then be collected by the normal sweep. All instances must share the same persistent staging volume;
  a marker lookup error fails closed. Do not mix builds unaware of markers with this version.
  Publication uses publish-then-confirm (§5 step 4), but some validation and cleanup paths still perform file I/O while
  database locks are held; see the accepted operational debt in `ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md`.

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
4. After commit, **publish-then-confirm** (`finishAttached`): (a) a short transaction (case + restaurant locks) checks the
   restaurant still references the attached path — if not, nothing is published and any file is retired; (b) **outside any
   transaction or lock**, a durable private publication receipt is created and verified, then the verified bytes are written
   with a temp file and an atomic no-overwrite hard link; (c) a second short
   transaction re-checks the reference — if the owner replaced or removed the logo meanwhile, the file just written is
   unlinked (`ImageStorageService.deleteImage`, which refuses while anything references it). Step (c) always runs after the
   write completed, so delayed I/O, a transaction timeout or a concurrent Staff replacement cannot leave an obsolete public
   file. Only after the public file is verified is the private recovery copy cleaned. A retry or sweep finishes any
   interrupted publication. `READY` waits for this step; a crash may temporarily leave a committed path without a file.
   The receipt remains even if the case or asset row is removed. Every sweep revisits it and retries guarded deletion of an
   unreferenced file with the exact fingerprint. No timeout or grace period is assumed to bound a delayed publisher. A missing
   or altered receipt fails publication closed; an inaccessible or altered public file is retained for investigation.

The database row is the source of truth; every interruption point is safe:

| Crash point | State left | Recovery |
|---|---|---|
| before attach commit | `STAGED`, staged file; no public file | retry attaches |
| after commit, before publication | `ATTACHED`, staged file; restaurant path exists but file is absent | retry or sweep publishes before deleting the private copy |
| after publication, before cleanup | `ATTACHED`, both copies exist | retry or sweep verifies the final copy, then removes the private copy |
| attach lost a race with a discard | no public copy has been written | cleanup removes the private copy |
| after the file landed, before the confirmation, owner replaced the logo | public file nobody references, durable receipt (even if the case was deleted) | receipt sweep retries fingerprint-verified, reference-guarded cleanup |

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
5. delete staging files that neither a live branding row nor a menu-image row owns once older than 1 hour, plus stale temp files;
6. reconcile permanent private `.published-<uuid>.<ext>` receipts against public files, checking the recorded SHA-256 and
   all database references before unlinking. Receipts remain indefinitely, including after case deletion, so arbitrarily late
   writes can be found. They add one small file per publication; monitor inode consumption and sweep duration.

List removal and delivery discard staged rows in the same transaction as the case change. Ordinary cancellation discards them
after the case update; the terminal-case sweep is its recovery path. None touches an `ATTACHED` asset.

---

## 7. Migration and rollback

`20261203100000_onboarding_branding_assets`: forward-only and additive (two enums + one table; no existing table, column or row
changed). RLS and `REVOKE` follow `20261128090000_onboarding_cases`.

The following is the branding DDL only, **not a complete or standalone rollback**. Use the transactional procedure and migration-history cleanup in `ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md` §5; nothing else references this table:

```sql
DROP TABLE "onboarding_case_assets"; DROP TYPE "onboarding_asset_status"; DROP TYPE "onboarding_asset_kind";
```

Do not remove `<UPLOAD_LOCAL_DIR>/.onboarding-staging`: it holds private staged assets and durable publication receipts.
Application rollback and receipt handling are described in `ONBOARDING_V2_DEPLOYMENT_RUNBOOK.md`. Files already attached to restaurants are ordinary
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
  cancellation and cleanup, missing file fails closed, owner replacement before publication, expiry before provisioning,
  **a publication stalled past the transaction timeout with a concurrent Staff replacement (asserts no open transaction while
  stalled and no orphan afterwards; fails on the previous design)**, the sweep reconciling a writer that never confirmed, and
  the recovery routes (§10).
- UI contract `tests/contract/onboarding-branding.spec.ts` — client hints mirror the server limits, error-code mapping, Arabic /
  English key parity.
- Regression: `onboarding-cases-http`, `onboarding-menu-writer`, `onboarding-import-grants*` e2e suites.

## 9. Limitations

- Staged bytes are not re-encoded (EXIF metadata is kept, as with the Staff upload).
- Local-disk storage has the same single-volume limits as the rest of V1 media (`ImageStorageService`).
- A lost or altered staged file prevents READY until the operator replaces or omits the image (§10); restoring the exact
  validated bytes also works.
- Cleanup requires an accessible shared volume and database. Fingerprint mismatches and I/O failures fail closed and require
  operational investigation; the receipt is retained for a later sweep.

## 10. Recovery of unavailable branding after tenant creation

Code: `canRecoverBranding` (`onboarding-transitions.ts`), `OnboardingBrandingService.stage / remove`, view field
`brandingRecoverable`. The state: `FAILED`, REAL / TRIAL, tenant exists, not archived and `lastErrorCode =
ONBOARDING_BRANDING_ATTACH_FAILED` (the staged bytes are lost or altered before the attach, or the committed file cannot be
published and the private recovery copy is gone). A retry alone can never succeed. **No new route**: the existing
`POST` (replace) and `DELETE` (omit) of `/branding/:kind` open in exactly this state, with the same revision fence, case lock,
Origin / auth guards and audit (`recovery: true, attachedCleared` added to `onboarding.branding_staged` / `_removed`).

- Before deciding an image is missing, verify the correct shared uploads volume is mounted (runbook §6). Missing root or
  staging directories are refused with `503 ONBOARDING_BRANDING_STORAGE_UNAVAILABLE`; directory existence alone cannot prove
  that the correct volume is mounted.
- Only the branding images are editable. `PATCH` of details, mode, package or menu is still `409 ONBOARDING_NOT_EDITABLE`;
  no new image can be added for a kind that has none (recovery repairs what exists).
- **STAGED asset** (lost before the attach): replace = the new upload atomically supersedes the old row; omit = the row is
  removed. The retry attaches the replacement (or nothing).
- **ATTACHED asset** (committed, public file unpublishable): allowed only when the private **and** public bytes both verify
  as missing, else `409 ONBOARDING_BRANDING_AVAILABLE` (retry instead). The row is retired (`DISCARDED`); the restaurant's
  `logoAssetPath` / `coverAssetPath` is cleared **only if it still equals that file** (compare-and-set under the restaurant
  lock). A logo / cover Staff set meanwhile is never overwritten, and a replacement is later attached only if the
  restaurant has no value (`OWNER_VALUE_EXISTS` otherwise).
- Tenant, owner, package, branches, operations, settings and the committed menu are never touched. Tenant isolation:
  every query is scoped by the case id and the asset's `attached_restaurant_id` must equal the case's restaurant.
- Idempotency: a repeated decision carries a superseded revision (`409 ONBOARDING_REVISION_CONFLICT`); the unchanged `/retry`
  with the same provisioning key finishes the case and a second `/retry` is a replay.
- Console: the Branding step stays open in this state with an explanation; the last step explains
  `ONBOARDING_BRANDING_ATTACH_FAILED` in both languages.

Tests (`onboarding-branding.e2e-spec.ts`, "recovery of unavailable branding after the tenant exists"; saga-level in
`onboarding-v2-journey.e2e-spec.ts`): replace / omit a lost staged image, replace / omit an ATTACHED image, Staff change not
overwritten, refusals (available, other failure reason, details PATCH, stale revision, no image to repair), tenant isolation.
Equivalent recovery for menu images: `ONBOARDING_V2_MENU_WORKSPACE.md` §4.1.
