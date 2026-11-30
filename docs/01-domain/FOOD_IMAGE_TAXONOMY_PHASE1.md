# Food Image Taxonomy — Phase 1 (owner-approved 2026-11-29)

## Status and boundaries

Foundation checkpoint prepared from `main` / `feat/food-library-taxonomy-lifecycle` at `22d74783e9762c15ff070170f47b48d06efb11a3`. Not a completed feature. No production mutation, automatic publication, product assignment, merge or deployment. No new package or AI provider.

- [x] Additive global taxonomy schema, strict parent/child FK and indexes.
- [x] Seed-managed AR/EN/IT taxonomy; stable codes and no category management UI.
- [x] Add canonical presentation tags to the bootstrap dictionary (existing tag seed ownership rules remain).
- [x] Deterministic read-only planner for existing image classification, with ambiguous/unclassified cases reported, not guessed.
- [ ] Validate Prisma schema/migration on an isolated PostgreSQL database and run repository tests/CI.
- [ ] Verify the actual current inventory on an authorized isolated restored snapshot; reconcile all assets (the UI shows 71; do not assume 69 or 71 is the actual database count).
- [ ] Implement reviewed backfill, taxonomy read-only API, image filters/edit/bulk workflows, atomic approve-and-publish, safe archive/restore/delete, importer compatibility and responsive UI. Retire old columns/checks only after all paths and data are migrated and validated.

## Local isolated verification (PowerShell)

After applying the patch on the feature branch and confirming a disposable local PostgreSQL database, set `DATABASE_URL` to that database using the project's established local environment configuration. Do not reuse production credentials or a shared database. The new CLI accepts only loopback PostgreSQL, an explicitly matching database name ending `_dev`, `_test` or `_qa`, and `NODE_ENV=development` or `test`. Those checks are additional guards, not proof that the database is disposable. Do not use a tunnel to a production database.

```powershell
npm run prisma:validate --workspace=apps/api
npm run prisma:generate --workspace=apps/api
npm run seed:food-taxonomy --workspace=apps/api
npm run seed:food-tags --workspace=apps/api
npm run test --workspace=apps/api -- --runInBand food-taxonomy-catalog.spec.ts
npm run typecheck --workspace=apps/api
```

Only on a disposable restored database, after checking the exact target and applied migration history, apply the new migration using the established Prisma Migrate workflow. Do not use `prisma db push`. The offline seed command does not access DB. For testing the seed/planner, assuming the verified actual DB name is `wayta_food_taxonomy_qa`:

```powershell
$env:NODE_ENV = 'test'
$env:WAYTA_FOOD_TAXONOMY_DEV_APPLY = '1'
npm run seed:food-taxonomy --workspace=apps/api -- --apply-seed --expected-database-name wayta_food_taxonomy_qa
Remove-Item Env:WAYTA_FOOD_TAXONOMY_DEV_APPLY
# Existing food-tag bootstrap (only after confirming the isolated DB target):
npm run seed:food-tags --workspace=apps/api -- --apply
npm run seed:food-taxonomy --workspace=apps/api -- --plan-existing --expected-database-name wayta_food_taxonomy_qa
```

Repeat the taxonomy seed to check stable IDs and no duplicates. The planner uses a read-only transaction and reports missing seed codes and per-image category/subcategory suggestions and presentation tag conflicts. It does not apply assignments. Never commit the inventory report if it contains internal image IDs or names.

## Classification and preservation

- Existing manually set category/subcategory wins; never overwrite it.
- Use only existing explicit canonical tag codes, not fuzzy filename inference, business sectors, or related tags. A raw ingredient group requires explicit raw state. Generic `COFFEE` cannot distinguish hot/iced; manual review. A generic `PIZZA` can select the category without guessing subtype. Multiple distinct categories remain unresolved. Multiple matching subtypes in one category only propose the category.
- Presentation tags come directly from the legacy value if non-UNSPECIFIED and not already present. Conflicting states are reported, not overwritten. Existing tags remain intact.
- Future reviewed apply must be idempotent and transactional, preserve image IDs/paths/hashes/status/reviewer history, validate taxonomy parent relationships and detect stale metadata. No file writes/deletes and no automatic publish. Backfill must not mutate restaurant data.
- Preserve the old `food_image_assets_published_check` for now. A later compatibility migration must change it in step with the new atomic publish contract, after inventory/seed/backfill verification. Old importers still use legacy fields; do not remove them prematurely.
