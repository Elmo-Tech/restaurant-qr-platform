# Food image taxonomy — Phase 2 API and lifecycle

Status: implemented on draft PR #106. GitHub Actions passed all 7 workflows / 14 checks at 7c4320e4ae013ba6d9068c3b5be1ac47c2ba766a, including real PostgreSQL HTTP lifecycle and concurrency. Owner UI QA and inventory migration remain pending. Not a deployment candidate. Phase 1 passed all 14 checks at 0999b9d4a6840fb04a1301ae6045f6a5bc5b501e. This checkpoint does not migrate or publish real images.

## Platform-only contract

All routes below are under /api/v1/platform/food-images with the existing Platform session and Origin guards. No Staff or Guest access. No taxonomy administration or write endpoints.

| Method / route | Contract |
| --- | --- |
| GET /taxonomy | Seed-managed group -> categories -> subcategories, AR/EN/IT labels, stable UUID and code, sorted by sortOrder then code. |
| GET / | Existing paging, search and status; additional groupId, categoryId, subcategoryId, classification (CLASSIFIED / UNCLASSIFIED), comma-separated tagIds (AND). Legacy filters remain for the old UI only. Search includes original and optional translated names plus canonical tag aliases. |
| GET /:id | Existing view plus names AR/EN/IT, category/subcategory/group, revision and taxonomyManaged. |
| POST /upload | Existing validated upload remains DRAFT; file hash deduplication and suggestions unchanged. No automatic metadata approval. |
| PATCH /:id/metadata | expectedRevision, name, optional nameAr/nameEn/nameIt, explicit categoryId/subcategoryId (null allowed for Draft), tagIds (0–30). A full human metadata save invalidates approval and marks the image taxonomy-managed. |
| POST /taxonomy-bulk-apply | images [{ id, expectedRevision }], optional categoryId/subcategoryId, addTagIds/removeTagIds. Supplying a category with no subcategory clears the child. Tag-only edits preserve taxonomy. All mutations reset to Draft; archived or stale selections fail as a whole. |
| POST /approve-and-publish | images [{ id, expectedRevision }]. Every selected image must be Draft, taxonomy-managed, named, classified and have 1–30 canonical tags. A subcategory is optional and must belong to its category. One explicit action stamps reviewer and publication time, increments revision and commits audit in the same transaction. |
| POST /bulk-archive | Same revision batch. Draft/Published -> Archived, retain media and audit. |
| POST /bulk-restore | Same revision batch. Archived -> Draft, clear prior review/publication timestamps, retain tags/classification/media. |

All new writes reject stale revisions, invalid parents or unknown tags. Maximum 100 distinct images per batch. SERIALIZABLE transactions and the existing Prisma serialization-conflict helper map a competing write to FOOD_IMAGE_CHANGED (409), requiring a refresh rather than auto-retrying human approval against unseen metadata. Unchanged tag links retain their creation times. Revision increments include legacy service mutations.

## Staged compatibility

The additive second migration adds nullable image names, a revision and a taxonomy_managed marker; a replacement published check has separate legacy and taxonomy-managed branches. The original migration is never edited. Existing records retain their status, original name, review and file metadata. Legacy publication still requires its old reviewed state and sector; taxonomy-managed publication requires classification and reviewer. Old review/bulk/publish/archive/restore routes reject taxonomy-managed images. The existing importer continues creating unclassified legacy drafts until its cutover. The new bulk editor copies explicit legacy presentation to its canonical tag on transition (or respects explicit removal); conflicting legacy state tags require a human decision. A full metadata save is an explicit replacement and does not infer missing facts. The read-only planner must not re-infer legacy values for managed assets.

No permanent-delete endpoint in this checkpoint: product/category/restaurant and other media references are paths rather than a complete central FK registry, and file reclamation must be proven safe before enabling destructive deletion. Archive remains available and keeps the file. A later migration can retire legacy fields/checks and legacy routes after updated frontend, importer compatibility and reviewed inventory migration are all verified. No production data apply, no matching or menu assignment.

## Verification

The library workflow uses a marked disposable PostgreSQL 18 sandbox and Node 24. It inserts synthetic legacy assets before applying both forward migrations, checks their metadata/tag preservation and seeder idempotency, then exercises the real HTTP lifecycle and concurrency through AppModule and the strict sandbox guard. Existing library/importer tests, typechecks, builds and lint continue running. The production inventory, complete UI QA and actual backfill remain later gates.
