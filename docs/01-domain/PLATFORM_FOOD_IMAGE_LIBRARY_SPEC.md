# Platform Food Image Library — feature specification (draft)

Status: implemented on an isolated feature branch for review; not merged or deployed.

## Scope
The platform team (not restaurant staff) curates product photos through the Next.js Platform Console. The same NestJS API and PostgreSQL database remain authoritative. This first slice does not touch product image assignment, Guest menus, Excel/menu imports, packages, or restaurant tenant data.

The library supports five suitable sectors: RESTAURANT, CAFE, SWEETS, BUTCHER, HOME_FOOD. Each picture also has a human-verified presentation: RAW, COOKED or READY_TO_SERVE. These classifications are independent from its canonical food Tags. A photo of raw beef for a butcher and a cooked beef dish for a restaurant may share BEEF but must never be treated as interchangeable. A restaurant may also offer raw food; business type alone cannot determine a photo's preparation.

## Owner-approved taxonomy amendment (2026-11-29)

The preceding sector/presentation description and original admin workflow below are legacy behavior during the staged migration, not the target UX. The target is a global, seed-managed Group -> Category -> optional Subcategory hierarchy with multilingual AR/EN/IT labels and stable codes. Groups are organizational only; no taxonomy CRUD or management screen. An image belongs to at most one category and one valid child subcategory. Group is derived from Category. Category may be null during migration (unclassified); future publication must enforce a valid classification and canonical tags. Presentation values become the canonical `RAW`, `COOKED` and `READY_TO_SERVE` tags; `UNSPECIFIED` adds no tag. Never infer preparation from a protein or a related tag.

The target UI has search, group/category/subcategory/tag/status filters, the existing tag dictionary, image editing and bulk operations. Approve-and-publish becomes one explicit atomic operation with actor/time audit; archival keeps existing files and restores to Draft. Safe permanent deletion of unused images, if implemented, must prove no product references and respect shared storage. No source or licensing input fields are introduced. Existing provenance and authorized sourcing requirements are unchanged. Product-image assignment, menu import integration and automatic matching remain out of scope.

Milestone 1 adds nullable taxonomy relations, seeded labels, presentation tags and a deterministic read-only backfill planner. It does not edit any asset, change a status, remove the legacy columns/checks, or expose the new UI/API. The legacy publish path remains active until later milestones replace all relevant writers and readers. This staged checkpoint is not a complete feature or a deployment candidate by itself. See `FOOD_IMAGE_TAXONOMY_PHASE1.md` for isolated verification and data-preservation rules.

Milestone 2 implements the Platform-only taxonomy API, revision-checked metadata and bulk edits, atomic approve-and-publish with audit, and bulk archive/restore. A forward compatibility migration preserves the old publication constraint for legacy images and applies the new constraint to taxonomy-managed images. Optional AR/EN/IT image names are human-entered, not translated by inference. See `FOOD_IMAGE_TAXONOMY_PHASE2.md` for the contract and remaining gates; the old UI/legacy importer remain transitional until later milestones.

Milestone 3 replaces the old Platform gallery/editor controls with the taxonomy hierarchy, multi-tag filters, optional trilingual image names, explicit draft saving, and a single approve-and-publish action. Bulk edit/archive/restore uses revision-checked batches. No separate review action or sector/presentation controls remain in the new UI. The old state can be retained as a canonical tag during a deliberate metadata edit; no automatic production migration is performed. See `FOOD_IMAGE_TAXONOMY_PHASE3.md` for UI acceptance and browser QA.

Milestone 4 adds a reviewed, hash-bound backfill manifest and a separately guarded, sandbox-only rehearsal command. Every entry defaults to DEFER. Only explicitly approved classifications can be applied, atomically, with a verified active reviewer, exact source fingerprint/revision, seeded taxonomy parent checks, and the canonical legacy-state tag if unambiguous. Status, historical reviewer/publication timestamps, asset identifiers/paths/hashes and original tag links remain unchanged; revisions and updatedAt advance for migrated rows. Conflicts or missing historical review are deferred rather than repaired by guessing. The real inventory review and any live application still require separately authorized data access and release approval. See `FOOD_IMAGE_TAXONOMY_PHASE4.md`.

Final hardening retires the legacy HTTP mutation routes and the legacy publication service method. Import scripts create a Draft proposal, canonical tag links and the original provenance audit together in one database transaction. Existing duplicates without import evidence or intact media require manual reconciliation and are not overwritten. Taxonomy approval checks bounded stored-file size and SHA-256 before changing any publication status. The offline taxonomy SQL export is for a separately approved release, never an automatic production write. See `FOOD_IMAGE_TAXONOMY_RELEASE_READINESS.md` for rehearsal and remaining gates.

Owner-approved safe deletion (2026-11-30): the Platform Admin can permanently delete one archived, unused image after explicit confirmation and revision validation. Existing media references in products/categories/offers/restaurant branding, template and onboarding JSON and conservative persisted JSON reference locations refuse deletion. A durable deletion receipt and audit commit with removal of the library row/tag links, then verified file cleanup is attempted and can be retried. Canonical tags remain. The path and ID stay reserved; no new shared-library references may be introduced until a reference-aware assignment design is approved. See `FOOD_IMAGE_SAFE_DELETION.md`. No deletion is performed merely by migrating or seeding.

Production release preparation (2026-11-30): the owner declined optional local real-inventory rehearsal but not production safety gates. The sandbox CLI remains unchanged in scope; a distinct release-only reviewed backfill command binds the exact plan to database/cluster identity, release SHA, verified backup references, full inventory ID/hash set and an active reviewer. Approved rows are verified again (including file bytes) inside the atomic transaction; only classifications and canonical legacy-state tag links are written. Production retries require exact matching audit evidence. No implicit writes or deployment. See `FOOD_IMAGE_TAXONOMY_PRODUCTION_RUNBOOK.md`.

## Storage and database
Image bytes live in the existing Docker uploads volume; PostgreSQL stores an opaque /media path, hash, file metadata, review and publication status. The isolated, additive models are FoodTag, FoodTagAlias, FoodTagRelation, FoodImageAsset and FoodImageTag.

One canonical Tag has reviewed labels/aliases in Arabic, English and Italian; unlike a restaurant Category it describes a general food concept. Related Tags are optional discovery associations, NEVER synonyms, evidence of ingredients or proof of state/sector. No auto-tag may override a human choice.

## Admin workflow
1. Upload JPEG/PNG/WebP in bounded concurrency, max 5 MB per file. Validate MIME signatures, dimensions and SHA-256 duplicate hash. Save only DRAFT.
2. Suggest known tags conservatively from filename or edited name using the trilingual dictionary; an unknown or ambiguous name is not guessed. Suggestions remain unapproved until reviewed.
3. Admin checks actual image, edits name, chooses one of RAW/COOKED/READY_TO_SERVE, 1+ sector(s) and 1+ canonical tag(s).
4. Bulk apply speeds up shared metadata and resets previous review. The Admin must explicitly confirm individual or batch review before publishing.
5. Publishing requires backend-verified review and all mandatory metadata; a batch publishes atomically. Archiving retains physical files; restoring needs re-review.

Source/copyright/usage rights are intentionally omitted from the Admin interface as requested. A trusted internal sourcing policy remains required; the software does not verify licenses.

## Seeder
The first curated catalog contains 374 canonical tags, 1,317 names/aliases in AR/EN/IT and 75 soft related links. The default CLI command "npm run seed:food-tags --workspace=apps/api" is DRY RUN and reads no database. After migration, validated backups and explicit authorization, operators can run "npm run seed:food-tags --workspace=apps/api -- --apply". The script upserts stable codes/aliases and never resets restaurants or deletes records. Regional Arabic, Italian culinary meaning and ambiguous overlapping labels need continual editorial review; do not inflate counts with invented synonyms.

## Security and release
All API endpoints require the existing Platform Origin check and authenticated Platform session; never accept Restaurant IDs or client-supplied file paths as authority. Important changes are recorded in Platform Audit. The Platform console previews images through an authenticated /api/v1/platform endpoint. Existing public /media static delivery remains; the random file path is not a privacy guarantee for unpublished images. Strengthening that path before using private assets is a separate release blocker if confidentiality is required.

No migration, --apply seed, merge or production deploy without explicit release approval. Tests must verify dictionary uniqueness, multilingual suggestion safety, multi-sector correctness, upload checks, no publish before review, tenant isolation and desktop/mobile RTL/LTR.

## Out of scope
Restaurant business-type field (the current demoKind applies to temporary demos only), actual product-image matching, staff selector, AI visual recognition, external paid services and guest menu changes.

## Multilingual Tag Dictionary management

The Platform Admin can browse, create and edit canonical Tags without changing their stable codes. A Tag has exactly one authoritative AR / EN / IT label plus curated aliases per language. Edited labels remain searchable via the alias index, and existing image-to-Tag references remain valid. A conflicting normalized alias in the same language is rejected; never silently reassign an alias to another Tag. There is no destructive delete operation.

The initial seed is a bootstrap dataset only: re-running it must not overwrite Admin-curated labels or aliases, nor restore deliberately deleted aliases. New Tags and their initial aliases are created atomically. Existing custom tags and relations are retained.


## Smart Image Matching — owner-approved scope amendment (2026-11-30)

The owner has explicitly authorized implementation on `feat/smart-product-image-matching`, after reviewing the interactive prototypes. This amendment supersedes the earlier automatic-on-name-entry proposal and the Platform-only/assignment prohibition in DEC-073 **only for Restaurant Staff Product and Category images and Restaurant Menu Import**.

- Product and Category create/edit: keep existing ImageField, layout, fields, typography and mobile/RTL behavior. Suggestions start **only** after pressing the existing-style “Suggest images” button (“Suggest other images” for an existing image). Never search automatically on typing. Offer at most three suitable reviewed choices, explicit selection, existing upload/remove behavior, no-match/error feedback, no required image. Existing image is not overwritten without explicit confirmation. Changing the matching context invalidates a pending choice, not the already saved image.
- Menu Import: keep the existing review and no-image approval path. One batch suggestion action for included products and newly created categories. Strong candidates selected in review only, photo checkbox on each thumbnail, alternatives only for eligible candidates, select/deselect all and combined assignment count. Existing categories selected for reuse retain their images. No live change until approval; stale choices require explicit skip or review; no replacement by guessing.
- Shared reference: store the canonical library assetPath in existing Product.primaryImageAssetPath and Category.imageAssetPath. No copies, hard links or restaurant taxonomy mappings; no Product/Category schema changes. Only currently PUBLISHED, taxonomy-managed, reviewed and intact eligible photos. Use IDs/revisions, server-side authorization and matching; never accept an arbitrary path as assignment authority. Keep archived references valid and protect library-owned/deleted paths from generic cleanup; preserve permanent deletion safeguards and unrelated DB fences. No staff library browse or external provider. Onboarding import remains excluded.
- Technical delivery: conservative deterministic matching against live multilingual reviewed names, taxonomy and canonical aliases/tags; full identity, no broad fallback, no related-tag inference. Prefer no match to an inaccurate suggestion. Stage safety foundation, staff API and UI, import transaction/selection handling and real PostgreSQL/regression/browser verification. Exact-name/canonical-alias matching is an initial conservative slice; contextual ingredient-only matching and broader coverage require explicit safe evidence and tests. No accuracy or production inventory claims. No merge/deployment or production database change authorized.

Implementation status: this amendment records owner-approved behavior; feature not yet release-ready. The original discovery and previously applied migrations remain historical records.
