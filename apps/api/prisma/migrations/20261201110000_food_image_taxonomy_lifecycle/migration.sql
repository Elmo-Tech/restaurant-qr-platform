-- Phase 2: allow reviewed taxonomy-managed images to publish without legacy
-- sector/presentation fields. Existing assets retain their original constraint
-- until explicitly transitioned. This migration changes no asset's status.
ALTER TABLE "food_image_assets"
  ADD COLUMN "name_ar" VARCHAR(160),
  ADD COLUMN "name_en" VARCHAR(160),
  ADD COLUMN "name_it" VARCHAR(160),
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "taxonomy_managed" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "food_image_assets_revision_check" CHECK ("revision" >= 0);

ALTER TABLE "food_image_assets" DROP CONSTRAINT "food_image_assets_published_check";
ALTER TABLE "food_image_assets" ADD CONSTRAINT "food_image_assets_published_check" CHECK (
  "status" <> 'PUBLISHED' OR (
    "reviewed_at" IS NOT NULL AND "published_at" IS NOT NULL AND (
      ("taxonomy_managed" AND "category_id" IS NOT NULL AND "reviewed_by_admin_id" IS NOT NULL)
      OR (NOT "taxonomy_managed" AND "presentation" <> 'UNSPECIFIED' AND cardinality("sectors") > 0)
    )
  )
);
