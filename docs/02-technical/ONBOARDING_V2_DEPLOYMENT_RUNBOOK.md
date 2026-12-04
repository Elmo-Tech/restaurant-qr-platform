# Onboarding V2 — deployment and rollback runbook

Scope: the Onboarding V2 change set (PR #126): two forward migrations, new API routes, the Platform console steps. This
document is guidance for a **separately approved** deployment; nothing here authorizes a deployment, a migration run
against a real database or a production data change. Read it with `COOLIFY_DEPLOYMENT.md`,
`COOLIFY_PREBUILT_GHCR_RUNBOOK.md` and `ONBOARDING_API_AND_PERSISTENCE.md` §7 (A2 cutover).

## 1. What ships

| Item | Detail |
|---|---|
| Migrations (additive, forward-only, no data rewrite) | `20261203100000_onboarding_branding_assets` (2 enums + `onboarding_case_assets`), `20261203130000_onboarding_menu_workspace` (`onboarding_case_menu_images`). Both enable RLS and revoke `PUBLIC` / `anon` / `authenticated`. |
| Ordering note | `…100000` sorts **before** main's already-applied `20261203120000_menu_import_image_uploads`. Rehearsed on a database at main's schema with the real `prisma migrate deploy` (Prisma 7.10.1, PostgreSQL 18): both apply, exit 0, no warning, main's `_prisma_migrations` rows unchanged. |
| New file locations | `<UPLOAD_LOCAL_DIR>/.onboarding-staging/` (private; branding and menu images) |
| New hourly sweeps | `OnboardingBrandingService.cleanup`, `OnboardingMenuImagesService.sweep` (skipped when `NODE_ENV=test`) |
| Policy defaults (unchanged by this runbook) | WhatsApp-only package + valid number → ordering switched on automatically; combined packages → Dashboard unless the operator chooses otherwise; at most 20 additional branches, created `INACTIVE` and labelled as such in the review and handoff; delivery zones are not prepared; the import-grant policy is unchanged. |

## 2. Shared volume requirements (hard requirements)

1. **One filesystem for staging and `/media`.** `.onboarding-staging` lives *inside* the upload directory. Menu images are
   published with a hard link; branding also uses a temporary file and a no-overwrite hard link. Hard links fail with `EXDEV`
   across filesystems or separate volume mounts. Mount **one** volume at `UPLOAD_LOCAL_DIR`
   (`/var/lib/restaurant-qr/uploads`), never a separate mount for the staging sub-directory.
2. **Every API instance mounts the same volume** (including a blue/green overlap and any one-shot job that runs the API
   code). Staged bytes written by one instance are read, published and swept by another; the database row is the source of
   truth and the sweeps assume all instances see the same files.
3. **The volume must support hard links** (`ln` between two files of the directory); verify before the release:
   `docker exec <api> sh -c 'cd $UPLOAD_LOCAL_DIR && touch .hl-a && ln .hl-a .hl-b && rm .hl-a .hl-b && echo ok'`.
4. **Dot-directories stay private.** Only the API serves `/media` (Express static, dot-files ignored; the gateway proxies
   `/media/` to the API). Never serve the volume directly (nginx `alias`, CDN origin, object store sync) without denying
   `/.onboarding-staging/`; verify `GET /media/.onboarding-staging/x` answers 404 after the release.
5. **Back up the database and the uploads volume together, before the release** (see `COOLIFY_DEPLOYMENT.md` §11). A
   restore of one without the other leaves rows without files or files without rows (the sweeps tolerate the latter only).
6. The API process user must be able to create `0700` directories / `0600` files in the volume; the public copy is `0644`.
7. Preserve private `.published-<uuid>.<ext>` receipts indefinitely across restarts, backups and restores. They are not
   disposable staging files: both hourly sweeps use them to reconcile public files even after cases or rows disappear and
   after arbitrarily delayed writes. Monitor inode use, sweep duration and storage/ownership failures; mismatched fingerprints
   fail closed and require investigation. Back up the receipts with the same upload volume.
8. Preserve private `.pending-<uuid>` upload markers with the volume. A crash or uncertain transaction response can leave
   one indefinitely; neither sweeper removes it by age. It protects the matching staged file and can block cleanup or
   readiness. To reconcile, first stop and drain **all** API writers and sweepers and ensure no delayed writer can resume;
   verify ownership in both `onboarding_case_assets` and `onboarding_case_menu_images`, preserve every owned file, and
   only then remove the marker. An unowned file may subsequently be collected by the normal sweep. Do not use this procedure
   while any old or new writer can still access the volume.

## 3. Mixed-version writer restrictions

Treat **onboarding writers of different versions as unsafe**. A "writer" is any API instance able to serve a Platform
onboarding request, run the provisioning saga or run the sweeps.

- Required order: take backups → stop / drain the old API writers (no in-flight provisioning, import or upload) → run
  `prisma migrate deploy` (the one-shot `migrate` service) → start only the new API → reopen writes. The existing A2 rule
  (`ONBOARDING_API_AND_PERSISTENCE.md` §7) still applies: no A1/A2-old writer against the migrated database.
- Why an old writer is unsafe against V2 data (from the code and the rehearsal; the old build was not booted):
  - it does not know `onboarding_case_assets`: a case it provisions never attaches staged logo / cover, and its cancel /
    delivery paths do not discard staged rows or files;
  - it does not know `onboarding_case_menu_images`: it would publish a draft but never promote or delete staged images;
  - its draft sanitizer rejects V2 fields (`key`, `image`): a draft saved by V2 reads as "menu incomplete" until reset, and
    V2 `operations` details are ignored — an old writer must never save a case that V2 touched.
- **Several new-version instances at the same time are safe**: every action takes the case row lock and checks the
  revision; sweeps are idempotent. Identical limits and synchronized clocks are still required (A2 rule).
- While both versions might run (rolling deploy, a stuck old container), keep the Platform operator console closed to
  onboarding actions; the Guest and Staff apps are not affected by this restriction.

## 4. Release sequence

1. Preflight (read-only): `git rev-parse HEAD` equals the reviewed SHA; CI green on that SHA; the volume checks of §2,
   including independent verification that every API instance mounts the intended shared persistent volume (directory
   existence alone is not proof). This volume identity verification is a mandatory production gate; do not proceed if it
   cannot be established. The `migrate status` of a **copy** of the production database (restore the backup to a disposable database) lists exactly the
   two V2 migrations as not yet applied.
2. Backups of the database and the uploads volume; verify a restore of both into a disposable environment.
3. Quiesce onboarding writes and stop the old API writers (§3).
4. `prisma migrate deploy` through the existing one-shot `migrate` service (never `db push`). It applies both migrations in
   sorted order.
5. Confirm the migration service exited successfully and `prisma migrate status` reports the expected schema; resolve any failure before starting writers. Start the new API (single instance first). Boot logs must show no sweep error; `GET /health` returns `200 {"status":"ok"}` and `GET /ready` returns `200 {"status":"ready"}`. Both routes are unprefixed. `/ready` checks only current PostgreSQL connectivity (`SELECT 1`), not migration completion or schema compatibility; a successful readiness probe cannot replace the migration gate.
6. Smoke on a **test** case only (no customer data): create a REAL case, upload a logo, stage a menu image, review,
   provision to READY, open the Guest menu, check the logo / image URLs under `/media/`, check that
   `/media/.onboarding-staging/` answers 404. The committed browser journey
   (`ONBOARDING_V2_BROWSER_JOURNEY.md`) automates this against a disposable stack.
7. Reopen onboarding writes; scale to the intended number of identical new API instances.

## 5. Rollback

Application rollback is **not** free once V2 cases exist. Decide before starting.

**Preconditions to roll the application back to the previous build** (read-only checks; all must hold, otherwise fix
forward instead):

```sql
-- No case is mid-provisioning, and none is waiting for a repair that only V2 can perform.
SELECT status, last_error_code, count(*) FROM onboarding_cases
 WHERE status IN ('PROVISIONING','MENU_SETUP')
    OR (status = 'FAILED' AND last_error_code IN ('ONBOARDING_BRANDING_ATTACH_FAILED','ONBOARDING_MENU_IMAGE_UNAVAILABLE'))
 GROUP BY 1,2;                                   -- expect 0 rows
-- No committed menu still has staged images waiting for promotion (committed /media/<id> URLs would stay 404).
SELECT count(*) FROM onboarding_case_menu_images i JOIN onboarding_cases c ON c.id = i.case_id
 WHERE c.menu_published_at IS NOT NULL;           -- expect 0
-- No attached branding is waiting for its public file.
SELECT count(*) FROM onboarding_case_assets WHERE status = 'ATTACHED' AND files_cleaned_at IS NULL;   -- expect 0
```

1. Stop onboarding writes and the new API; start the previous API image against the **same** database and volume. The old
   build ignores the two new tables and the staging directory; its `migrate deploy` is "No pending migrations".
2. Drafts saved by V2 (`key` / `image` fields, `operations`) are rejected or ignored by the old build: reset or re-enter
   them, or stay on V2 (§3). Restaurants, branding and menu images already published are ordinary `/media/<uuid>.<ext>`
   files referenced by `restaurants` / `products` / `categories` and stay valid.
3. The schema does **not** need to be rolled back and normally must not be. Rolling it back drops staged rows.

**Optional schema rollback** (only after the application rollback, with verified backups, and when the tables hold nothing
you need; the old build ignores them otherwise):

Run the entire block in **one session** with errors stopping execution (for example, `psql -X -v ON_ERROR_STOP=1`); do not execute individual statements separately. All V2 writers and migration jobs must remain stopped. On any error or interrupted connection, do not continue or start writers: verify the transaction rolled back and inspect both schema and migration history before choosing recovery.

```sql
BEGIN;
DROP TABLE "onboarding_case_assets"; DROP TYPE "onboarding_asset_status"; DROP TYPE "onboarding_asset_kind";
DROP TABLE "onboarding_case_menu_images";
DELETE FROM _prisma_migrations
 WHERE migration_name IN ('20261203100000_onboarding_branding_assets','20261203130000_onboarding_menu_workspace');
COMMIT;
```

The `DELETE` is **required**: with the rows left, `migrate deploy` and `migrate status` report "up to date" while the tables
are missing, and `migrate resolve --rolled-back` refuses (`P3012`, it only accepts failed migrations). Rehearsed: after
the statements above, all pre-existing data and the schema signature equal main's, and a later `migrate deploy` re-applies
both migrations. Staged files and permanent publication receipts stay under `<UPLOAD_LOCAL_DIR>/.onboarding-staging`. Do not remove
receipts: an old build does not run their V2 sweeper, so application rollback requires a separately reviewed reconciliation
plan and monitoring until V2 is restored.

**Accepted operational debt:** Some validation and cleanup paths still perform filesystem I/O while database transactions or row locks are held; a slow or unavailable volume can prolong locks or cause transaction timeouts. Publication itself uses the separate publish-then-confirm protocol, not an I/O-under-lock guarantee for all paths. Monitor lock waits, transaction timeouts and storage latency; investigate persistent failures before reopening writes. Receipt sweeps read the staging directory and revisit every retained receipt, rather than using bounded batches or a cursor; work and inode use grow with lifetime publications, and multiple API instances can repeat the work. Monitor receipt count, inode use, sweep duration and database/storage load. Batching or indexing requires a separately reviewed design that preserves indefinite receipts, fingerprint checks and reference-guarded reconciliation; do not delete receipts to reduce load.

## 6. Operator recovery (no redeploy, no database access)

**Before omitting or replacing an apparently missing image, have an infrastructure operator verify that the correct
persistent uploads volume is mounted and shared by every API instance.** If onboarding assets exist, a missing root or
private staging directory also blocks ordinary onboarding uploads, so another case cannot silently recreate it. This is
only a fail-closed check, not proof of mount identity: an empty or wrong mounted volume can contain a directory and make
intact assets look missing. Do not make an omission decision until the independent check succeeds; restore the intended
volume first if it is absent. Do not change mounts while any API writer or sweep is running. Recovery is an explicit
operator decision, not proof that the original bytes are lost.

| Symptom (case view) | Meaning | Action |
|---|---|---|
| `FAILED`, `brandingRecoverable`, `ONBOARDING_BRANDING_ATTACH_FAILED` | a logo / cover is lost or cannot be published | Branding step: replace or remove it, then `Retry` on the last step (`ONBOARDING_V2_BRANDING.md` §10) |
| `FAILED`, `menuRecoverable` | menu not yet published; draft or staged image problem | repair the draft in the Menu step, then `Retry` (`ONBOARDING_V2_OVERVIEW.md`) |
| `FAILED`, `menuImagesRecoverable`, `ONBOARDING_MENU_IMAGE_UNAVAILABLE` | menu committed; a staged image is lost | Menu step: replace or continue without each listed image, then `Retry` (`ONBOARDING_V2_MENU_WORKSPACE.md` §4.1) |
| `MENU_SETUP` right after an operator changed an import grant | the readiness check was fenced by the revision change | send the same provisioning key again (`POST …/provision`, no password); it resumes to READY (tested) |

None of these recreates the tenant, edits committed settings or overwrites what Staff changed.

## 7. Verification evidence for this change set

See `ONBOARDING_V2_VERIFICATION.md` (commands, SHAs and results of the final stabilization pass).
