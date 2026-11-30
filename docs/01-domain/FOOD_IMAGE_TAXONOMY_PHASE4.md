# Food image taxonomy — Phase 4 reviewed inventory migration

Status: rehearsal implementation on draft PR #106 passed all 7 workflows and 14 checks at b9a816ded93c963eeec1556e710d858d6798f812; final hardening changes require their own current-head CI. Phase 3 passed 7 workflows / 14 checks / 3 Playwright scenarios at febebddd91c99b1af4fa214733c5fb52568e6756. No real inventory snapshot has been provided or accessed in this milestone. The UI previously displayed 71 images; that is not a verified database count.

## Review and preservation contract

1. Restore an authorized, isolated copy of food-library metadata into a dedicated marked PostgreSQL sandbox. Do not connect to a production server or a forwarded production connection. Use the branch migration chain and seed the canonical tags and taxonomy. Media previews for human review must come from an authorized matching snapshot; the CLI never reads or writes image bytes.
2. Generate a private review manifest using the new command. The report contains names, image IDs, status, legacy state/sector, existing tag codes, proposed category/subcategory, revision, source invariant fingerprint and blockers. All decisions default to DEFER, including confident proposals. Existing taxonomy-managed images remain untouched.
3. An authorized Platform Admin reviews each actual image and its tags against the report. Keep DEFER for uncertain images; explicitly set decision to APPLY and the approved target codes for each selected entry. A category is required, a subcategory is optional and must belong to it. The reviewer may choose a valid category for ambiguous/unmatched proposals, but may not replace an existing human classification. Record the reviewing active Platform Admin ID in reviewedByAdminId. The reviewer ID is operator-supplied attribution, not authentication: this offline rehearsal requires a separately authorized operator and real human approval. Do not manufacture IDs, approvals, translations or classifications.
4. Blocked cases (conflicting legacy state tags, missing original publication review, invalid names/tag count, exhausted revisions, already managed rows) remain deferred; resolve them in a separate human-reviewed workflow, never by inventing historical metadata. The exact legacy state becomes a canonical tag only when not already present and non-conflicting. UNSPECIFIED does not add a tag. Existing tag IDs and original link timestamps are preserved.
5. Hash the exact approved manifest bytes, verify read-only, then apply only on the approved marked sandbox. Up to 100 approved images per atomic transaction; for larger inventories review bounded batches. No automatic re-review or retry after a conflict. A stale source, missing target, mismatched category, missing reviewer, conflicting state or invalid member aborts the entire approved batch. Repeat a successfully applied manifest only as an idempotency check; an exact after-state is a no-op with no additional audit. A subsequent unrelated edit is stale, not a successful retry.
6. Check the inventory report again and reconcile totals and unresolved cases. Do not commit manifest files or internal image metadata to GitHub. Keep private snapshots/backups and reviewer records under the operator's approved retention policy.

The only intentional image-row changes are categoryId/subcategoryId, taxonomyManaged, revision and updatedAt, plus addition of the unambiguous legacy-state tag link. Preserve IDs, original/translated names, file metadata/path/hash, status (including Published and Archived), prior reviewer and publication times, original tags, and createdAt. Do not publish Draft images, alter restaurant data, assign product images, delete media, or delete legacy columns. Audit action platform.food_images_taxonomy_migrated records reviewer, manifest hash, affected IDs and count in the same transaction. It does not replace historical publication review.

## Sandbox-only operator commands (PowerShell)

The command intentionally cannot apply to production. It never loads the root .env and never falls back to DATABASE_URL. The separately provided WAYTA_FOOD_TAXONOMY_MIGRATION_DATABASE_URL must refer to 127.0.0.1, a dedicated restaurant_qr_it role, database name restaurant_qr_food_*_test, schema public, and the existing integration sandbox marker restaurant-qr-integration-sandbox. NODE_ENV must be test. The connected role/name/marker/schema/UTC session are rechecked inside the transaction. A marker and loopback are extra guardrails, not a substitute for actual isolation, authorization and least-privilege provisioning. Do not mark a real or shared production-like database merely to pass the guard.

After generating Prisma client and applying/validating the forward migrations and seeds on the separately verified sandbox, configure the dedicated URL securely in the environment. Example name only (no credentials):

```powershell
$env:NODE_ENV = 'test'
$db = 'restaurant_qr_food_inventory_test'
# Set WAYTA_FOOD_TAXONOMY_MIGRATION_DATABASE_URL using the authorized sandbox configuration.
npm run --silent migrate:food-taxonomy --workspace=apps/api -- --plan --expected-database-name $db | Set-Content -Encoding utf8NoBOM -Path 'C:\private-review\food-taxonomy-plan.json'
# Review and edit a private copy named food-taxonomy-reviewed.json.
$file = 'C:\private-review\food-taxonomy-reviewed.json'
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
npm run --silent migrate:food-taxonomy --workspace=apps/api -- --verify --expected-database-name $db --manifest $file --manifest-sha256 $hash
# Only after explicit sandbox application approval and a successful verify:
$env:WAYTA_FOOD_TAXONOMY_BACKFILL_APPLY = '1'
try {
  npm run --silent migrate:food-taxonomy --workspace=apps/api -- --apply-reviewed --expected-database-name $db --manifest $file --manifest-sha256 $hash
} finally {
  Remove-Item Env:WAYTA_FOOD_TAXONOMY_BACKFILL_APPLY -ErrorAction SilentlyContinue
}
```

Use PowerShell 7+ for utf8NoBOM or another verified UTF-8 without BOM writer. Confirm exit codes before using a report. A SHA-256 is an integrity check for the exact reviewed bytes, not a signature or authorization token.

## CI and release gates

GitHub Actions rehearses against the existing six synthetic legacy image rows plus a Published fixture without a historical reviewer. The CLI tests read-only planning/verify, guarded URL/role/marker and explicit opt-in, exact manifest hash, active reviewer, invalid child, preservation of existing classification, state conflict, missing original review, duplicate IDs, stale revision and atomic refusal. It approves synthetic cases only (including an explicit human-choice simulation for an ambiguous row), checks status/reviewer/media metadata and original tags, checks atomic audit and exact idempotent replay, and rejects a retry after a later revision. Existing HTTP, database, importer and browser regressions remain required.

The real inventory count, per-image human classification review, backup verification, production-approved application mechanism, legacy importer contract retirement and any safe destructive-delete feature remain open. Existing importers still produce legacy proposals as Draft and remain compatible with the console; they do not publish. Do not retire legacy routes/fields until every relevant writer and the real inventory have been reconciled. No production access, merge or deployment authorized by this rehearsal.
