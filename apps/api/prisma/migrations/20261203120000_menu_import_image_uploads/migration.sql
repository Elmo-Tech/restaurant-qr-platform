-- Additive staged-media ownership and retryable cleanup. No existing rows
-- or files are changed. Product/Category and existing library contracts stay intact.
CREATE TABLE "menu_import_image_uploads" (
  "id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "row_id" UUID NOT NULL,
  "asset_path" TEXT NOT NULL,
  "mime_type" VARCHAR(40) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "context_key" VARCHAR(64) NOT NULL,
  "state" VARCHAR(16) NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "menu_import_image_uploads_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "menu_import_image_uploads_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "menu_import_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "menu_import_image_uploads_identity_check" CHECK (
    "state" IN ('WRITING','STAGED','CLEANUP_PENDING')
    AND "asset_path" ~ '^/media/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    AND "size_bytes" BETWEEN 1 AND 5242880 AND "sha256" ~ '^[0-9a-f]{64}$'
    AND "context_key" ~ '^[0-9a-f]{64}$'
  )
);
CREATE UNIQUE INDEX "menu_import_image_uploads_asset_path_key" ON "menu_import_image_uploads"("asset_path");
CREATE INDEX "menu_import_image_uploads_job_id_row_id_state_idx" ON "menu_import_image_uploads"("job_id","row_id","state");
CREATE INDEX "menu_import_image_uploads_state_expires_at_idx" ON "menu_import_image_uploads"("state","expires_at");
CREATE UNIQUE INDEX "menu_import_image_uploads_one_staged_row" ON "menu_import_image_uploads"("job_id","row_id") WHERE "state" = 'STAGED';
CREATE UNIQUE INDEX "menu_import_image_uploads_one_writing_row" ON "menu_import_image_uploads"("job_id","row_id") WHERE "state" = 'WRITING';
ALTER TABLE "menu_import_image_uploads" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "menu_import_image_uploads" FROM PUBLIC;
DO $roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "menu_import_image_uploads" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "menu_import_image_uploads" FROM authenticated;
  END IF;
END;
$roles$;
CREATE OR REPLACE FUNCTION public.food_library_path_in_use(p_filename text)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
SET row_security = off
AS $refs$
  SELECT
    EXISTS (SELECT 1 FROM public."restaurants" WHERE strpos(lower(coalesce("logo_asset_path"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("cover_asset_path"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."products" WHERE strpos(lower(coalesce("primary_image_asset_path"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."categories" WHERE strpos(lower(coalesce("image_asset_path"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."offers" WHERE strpos(lower(coalesce("image_asset_path"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."restaurant_template_configs" WHERE strpos(lower(coalesce("draft_settings"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("published_settings"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."restaurant_exclusive_designs" WHERE strpos(lower(coalesce("draft_settings"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("published_settings"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."onboarding_cases" WHERE strpos(lower(coalesce("details"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("mode_config"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("demo_history"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("menu_draft"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."contracts" WHERE strpos(lower(coalesce("terms"::text, '')), p_filename) > 0 OR strpos(lower(coalesce("issued_assets"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."order_promotions" WHERE strpos(lower(coalesce("config_snapshot"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."menu_import_products" WHERE strpos(lower(coalesce("price_options"::text, '')), p_filename) > 0)
    OR     EXISTS (SELECT 1 FROM public."menu_import_image_uploads" WHERE "state" IN ('WRITING', 'STAGED') AND strpos(lower("asset_path"), p_filename) > 0);
$refs$;

REVOKE ALL ON FUNCTION public.food_library_path_in_use(text) FROM PUBLIC;
CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "asset_path" ON public."menu_import_image_uploads"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('asset_path');
