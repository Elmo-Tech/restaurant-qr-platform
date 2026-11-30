# WAYTA — food-image taxonomy production release runbook

Status: preparation only, PR #106. No production application or merge/deployment authorized. Owner declined optional local real-inventory rehearsal. Current-head CI, backups, human review, read-only production verification and separate execution approvals remain mandatory.

## Verified baseline and deferred inventory

Operator supplied read-only output on 2026-11-30: 71/71 files present, matching stored hashes and sizes; 69 match the owner-accepted source pack exactly. 70 Draft (two Smoothie rows historically reviewed) and 1 Published. 41 category + subcategory proposals, 27 category-only proposals; generic COFFEE, custom MEAT2 raw-meat image and untagged Screenshot need manual review. Preserve MEAT2 and existing tag labels/aliases. Do not infer meat subtype, delete screenshot or publish any Draft. Private 71-image review report on the owner's PC is a selection aid, not an executable manifest. Prior owner quality/right acceptance is not classification approval or third-party license verification.

## 1 — release gates (before any write)

- Confirm current main, reviewed PR head and all required checks on that head. Separately approve merge and successful manual main GHCR production image build. Pin full successful main SHA and image digest; the CLI binds the supplied SHA, it cannot attest its own container image.
- Use existing Coolify Production application/project `k9f0hhxjgktrzd9ln5m3mzsu` after verifying current running API image, Compose label, exact private network, postgres DB/user, postgres_data and uploads mounts. Do not create a replacement project or bind new volumes. See COOLIFY_PRODUCTION_GHCR_RELEASE.md and FOOD_IMAGE_PRODUCTION_DRAFT_IMPORT_RUNBOOK_20261116.md.
- Verified, recoverable OFF-server DB backup AND uploads backup; distinct immutable backup reference IDs; record hashes, backup verification/restoration evidence and authorized operator. Acknowledgment values do not verify backup existence. Do not send credentials or full backups in chat/Git. Owner waived optional local inventory rehearsal, not backup recovery verification.
- Use a controlled maintenance window for schema+seed+API/Platform cutover. Pause Food Library admin writes, import jobs and direct media/DB modifications from before fresh inventory plan to verification. Preserve restaurant ordering and other tenant flows; if coordinated deployment requires downtime, agree it before release.
- Record baseline inventory counts, historical review/audit and file integrity. Repeat fresh read-only inspection at release; stop if unexpected changes. Do not assume 71 forever.

## 2 — discover identity (read-only)

In the actual production postgres container, use its existing POSTGRES_USER/POSTGRES_DB with psql -X -v ON_ERROR_STOP=1. Run:

```sql
BEGIN READ ONLY;
SELECT current_database() AS database, current_user AS role,
       (pg_control_system()).system_identifier::text AS cluster_id,
       oid::text AS database_oid
FROM pg_database WHERE datname=current_database();
COMMIT;
```

Keep this private; independently compare the exact identity from the one-shot job. The installed role must already have access to pg_control_system; if denied stop and review permissions, do not grant broad privileges or change markers just to pass.

## 3 — forward schema, seed, coordinated deployment

Use normal reviewed production Compose migrate service / Prisma migrate deploy, never db push or edit previously applied migrations. Existing legacy rows remain compatible. Verify three forward migrations (taxonomy foundation, lifecycle, safe deletion) succeeded. Prior to opening the new console, run the existing tag bootstrap from the exact successful production tools image after confirming target/backup. First `npm run seed:food-tags` (offline), then separately authorized `npm run seed:food-tags -- --apply` with existing explicit Compose DATABASE_URL. It preserves existing tag labels and removed aliases, adds missing codes/aliases and relation hints. Alias collision or interruption: stop; no automatic overwrite or deletion. Generate hierarchy seed offline using `npm run --silent seed:food-taxonomy -- --emit-seed-sql`; review exact UTF-8 SQL, SHA-256 and counts. Execute that reviewed SQL in the verified postgres container, using psql -X -v ON_ERROR_STOP=1, after rechecking identity. The SQL is transactional, preserves stable IDs and refuses parent mismatch. Do not pipe unreviewed output to production.

Confirm 4 groups / 38 categories / 311 subcategories and canonical RAW, COOKED, READY_TO_SERVE exist, custom tags preserved. Deploy matching API and Platform from the same approved main SHA in the existing project. No automated release from this PR. Gate opening the new console on successful schema/seed. If actual deployment ordering differs, pause console access until ready.

## 4 — reviewed classification-only operation

Separate production entrypoint: `npm run --silent release:food-taxonomy -- ...` inside exact pinned api-tools image (/repo/apps/api), using existing Compose migrate service run --rm --no-deps, same project and verified network/mounts. Use verified release SHA, not PR SHA if merge produces a new SHA. Bind the existing uploads volume read-only for this operation if supported by the reviewed Compose invocation; verify actual mount identity and read access. Mount a private review directory read-only (/review). Capture stdout to private owner-only files, never shared logs. Existing compose DATABASE_URL is NOT implicitly used by this CLI. Inside the trusted container set WAYTA_FOOD_TAXONOMY_PRODUCTION_DATABASE_URL="$DATABASE_URL" only after confirming it is the exact approved private Postgres service; no dotenv or fallback. NODE_ENV=production; UPLOAD_LOCAL_DIR=/var/lib/restaurant-qr/uploads. Do not echo the URL.

Arguments common to all three modes, populated from recorded operator evidence:

```bash
--expected-database-name <ACTUAL_DB>
--expected-database-user <ACTUAL_ROLE>
--expected-cluster-id <SYSTEM_IDENTIFIER>
--expected-database-oid <DB_OID>
--release-sha <SUCCESSFUL_MAIN_SHA>
--database-backup-ref <VERIFIED_DB_BACKUP_ID>
--uploads-backup-ref <VERIFIED_MEDIA_BACKUP_ID>
```

These are argument templates, not runnable commands. Backup IDs must be distinct non-secret references. For the actual invocation use a shell array/common args; verify paths and compose context before running. No default write mode.

- `--plan`: read-only repeatable-read. Fresh plan contains identity, sourceHashes (all IDs/hash pairs), nested manifest with all decisions DEFER, original revision/fingerprint, proposals and blockers. Match private visual review selections to exact production UUID+hash and current status/tags. Explicitly set nested manifest.reviewedByAdminId to the actual active Platform Admin who reviewed the images and change only the approved entries' decision to APPLY plus target category/subcategory codes. Leave all unresolved rows DEFER. Never copy the prior partial report directly as a release manifest or invent reviewer IDs. Reviewer attribution is operator-supplied, not login authentication; require separate recorded human approval. Preserve all other generated fields. Hash exact approved UTF-8 JSON bytes (sha256sum) and record approval.
- `--verify --manifest /review/approved.json --manifest-sha256 <HASH>`: read-only verify actual cluster/DB/user, exact identity, SHA, backup references, inventory IDs/hash set, active reviewer, parent constraints, original state/revision/invariant, and actual file hash/size. 1–100 approved entries. Stop if any check fails; fix/review fresh plan, not force.
- Separately obtain explicit apply authorization for that exact hash and approved count. Set WAYTA_FOOD_TAXONOMY_PRODUCTION_ALLOW=CLASSIFICATION_ONLY only for the one-shot operation. Run `--apply-reviewed --manifest /review/approved.json --manifest-sha256 <HASH> --confirm-production WAYTA_PRODUCTION_CLASSIFICATION_ONLY` with same common args. Writes revalidate inside Serializable transaction (no automatic retry); no schema/seed/media writes in this command. Audit and updates commit together. Keep file unchanged.
- Verify same manifest again. Expect applied count on first run, ready=0 and alreadyApplied=approved on verify after apply; replay is allowed only for exact after-state AND audit tied to this manifest/release/backup/reviewer. If outcome uncertain, inspect audit and verify; no blind retry or restore.

## 5 — postconditions and rollback

Read-only reconcile IDs/count, status counts, historical timestamps/reviewer, original links and byte hashes, classifications and added state tags; compare to fresh preflight, not fixed assumptions. Inspect audit event platform.food_images_taxonomy_migrated with rehearsal=false and exact SHA/backup refs. Inspect deferred images individually, do not mark as migrated. Verify Platform login, library load, existing previews, group/category filters, and existing published meat remains published even if deferred; smoke test Guest menu/staff ordering read flows. Do not publish a real Draft or delete a real image for smoke tests.

If schema/seed fails, stop rollout and keep the reviewed compatible release; inspect migration history and use reviewed forward correction. If verify fails, zero classification writes. If transactional apply fails, inspect audit and reverify (commit outcome can be uncertain on disconnect). If already applied and a classification is wrong, use a separately reviewed scoped correction preserving historical review, not wholesale database restore or blind down-migrations. Old API write compatibility with managed rows is intentionally restricted: rollback app version requires explicit review/maintenance, retaining forward schema. Full backup restore is a last-resort incident recovery with owner approval, as it can revert legitimate tenant orders. Keep original media; this migration never removes them.

## QA and ERP

Production-shaped CLI integration QA runs on a disposable synthetic CI clone of the marked test database, not production or real photos. Check target identity, URL/env/confirmation/backup/manifest gates, full inventory hashes, real synthetic PNGs, read-only verify, atomic refusal, preservation and audit-bound idempotency. Existing sandbox test remains required. Current-head result pending until Actions completes. No new schema migration or automatic deployment introduced by this command.

Title: Prepare Guarded Production Food Image Taxonomy Migration
Description: Implement a separately authorized production classification-only CLI, bind reviewed manifest to release/database identity and backup references, verify media and historical invariants, protect replay with audit evidence, and document the coordinated release/rollback procedure.
