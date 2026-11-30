-- Additive foundation. Existing image ids, files, tags, status and legacy
-- presentation/sectors remain unchanged. Do not rewrite the original migration.
CREATE TABLE "food_image_groups" (
  "id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name_ar" VARCHAR(120) NOT NULL,
  "name_en" VARCHAR(120) NOT NULL,
  "name_it" VARCHAR(120) NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "food_image_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "food_image_groups_code_key" ON "food_image_groups"("code");

CREATE TABLE "food_image_categories" (
  "id" UUID NOT NULL,
  "group_id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name_ar" VARCHAR(120) NOT NULL,
  "name_en" VARCHAR(120) NOT NULL,
  "name_it" VARCHAR(120) NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "food_image_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "food_image_categories_group_id_fkey" FOREIGN KEY ("group_id")
    REFERENCES "food_image_groups"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "food_image_categories_code_key" ON "food_image_categories"("code");
CREATE INDEX "food_image_categories_group_id_sort_order_idx"
  ON "food_image_categories"("group_id", "sort_order");

CREATE TABLE "food_image_subcategories" (
  "id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name_ar" VARCHAR(120) NOT NULL,
  "name_en" VARCHAR(120) NOT NULL,
  "name_it" VARCHAR(120) NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "food_image_subcategories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "food_image_subcategories_category_id_fkey" FOREIGN KEY ("category_id")
    REFERENCES "food_image_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "food_image_subcategories_code_key" ON "food_image_subcategories"("code");
CREATE UNIQUE INDEX "food_image_subcategories_category_id_id_key"
  ON "food_image_subcategories"("category_id", "id");
CREATE INDEX "food_image_subcategories_category_id_sort_order_idx"
  ON "food_image_subcategories"("category_id", "sort_order");

ALTER TABLE "food_image_assets"
  ADD COLUMN "category_id" UUID,
  ADD COLUMN "subcategory_id" UUID,
  ADD CONSTRAINT "food_image_assets_category_id_fkey" FOREIGN KEY ("category_id")
    REFERENCES "food_image_categories"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "food_image_assets_category_id_subcategory_id_fkey"
    FOREIGN KEY ("category_id", "subcategory_id")
    REFERENCES "food_image_subcategories"("category_id", "id")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "food_image_assets_subcategory_requires_category_check"
    CHECK ("subcategory_id" IS NULL OR "category_id" IS NOT NULL);
CREATE INDEX "food_image_assets_category_id_status_idx"
  ON "food_image_assets"("category_id", "status");
CREATE INDEX "food_image_assets_subcategory_id_status_idx"
  ON "food_image_assets"("subcategory_id", "status");

-- Global Platform data follows the original Food Library RLS boundary.
ALTER TABLE "food_image_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "food_image_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "food_image_subcategories" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "food_image_groups", "food_image_categories", "food_image_subcategories" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "food_image_groups", "food_image_categories", "food_image_subcategories" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "food_image_groups", "food_image_categories", "food_image_subcategories" FROM authenticated;
  END IF;
END $$;
