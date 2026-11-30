-- Forward-only receipt and media-path fence. No existing image is deleted here.
CREATE TABLE "food_image_deletions" (
  "image_id" UUID NOT NULL,
  "asset_path" TEXT NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "mime_type" VARCHAR(40) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "expected_revision" INTEGER NOT NULL,
  "requested_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "completed_at" TIMESTAMPTZ,
  CONSTRAINT "food_image_deletions_pkey" PRIMARY KEY ("image_id"),
  CONSTRAINT "food_image_deletions_path_check" CHECK (
    "asset_path" ~ '^/media/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
    AND "size_bytes" BETWEEN 1 AND 5242880 AND "sha256" ~ '^[0-9a-f]{64}$'
    AND "expected_revision" >= 0
  )
);
CREATE UNIQUE INDEX "food_image_deletions_asset_path_key" ON "food_image_deletions"("asset_path");
CREATE INDEX "food_image_deletions_completed_at_requested_at_idx" ON "food_image_deletions"("completed_at", "requested_at");
ALTER TABLE "food_image_deletions" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "food_image_deletions" FROM PUBLIC;
DO $roles$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "food_image_deletions" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "food_image_deletions" FROM authenticated;
  END IF;
END;
$roles$;

-- Scan every currently supported media-reference location, including draft and
-- published JSON. Match the UUID filename rather than an exact URL, so absolute
-- URLs, query strings and case variants conservatively block deletion.
-- row_security=off fails closed if the runtime role cannot see all tenant rows.
CREATE FUNCTION public.food_library_path_in_use(p_filename text)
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
    OR     EXISTS (SELECT 1 FROM public."menu_import_products" WHERE strpos(lower(coalesce("price_options"::text, '')), p_filename) > 0);
$refs$;
REVOKE ALL ON FUNCTION public.food_library_path_in_use(text) FROM PUBLIC;

-- Sharing live library files is NOT implemented in V1: normal replacement
-- workflows own their files and can unlink them. Refuse new sharing of a live
-- or deleted library path, while allowing a legacy reference to remain on the
-- same row (including promotion of a draft template setting to published).
-- Existing references are checked before deletion. Never disclose tenant data.
CREATE FUNCTION public.food_library_reject_shared_path()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $guard$
DECLARE
  col text;
  old_text text := '';
  new_text text := '';
  filename text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    new_text := new_text || ' ' || coalesce(to_jsonb(NEW)->>col, '');
    IF TG_OP = 'UPDATE' THEN
      old_text := old_text || ' ' || coalesce(to_jsonb(OLD)->>col, '');
    END IF;
  END LOOP;
  IF new_text = old_text THEN RETURN NEW; END IF;
  FOR filename IN
    SELECT DISTINCT lower(hit.parts[1])
    FROM regexp_matches(new_text,
      '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp))', 'gi') AS hit(parts)
  LOOP
    IF strpos(lower(old_text), filename) > 0 THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM public.food_image_assets WHERE asset_path = '/media/' || filename)
       OR EXISTS (SELECT 1 FROM public.food_image_deletions WHERE asset_path = '/media/' || filename) THEN
      RAISE EXCEPTION 'Food library media sharing is not available'
        USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION public.food_library_reject_shared_path() FROM PUBLIC;

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "logo_asset_path", "cover_asset_path" ON public."restaurants"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('logo_asset_path', 'cover_asset_path');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "primary_image_asset_path" ON public."products"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('primary_image_asset_path');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "image_asset_path" ON public."categories"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('image_asset_path');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "image_asset_path" ON public."offers"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('image_asset_path');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "draft_settings", "published_settings" ON public."restaurant_template_configs"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('draft_settings', 'published_settings');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "draft_settings", "published_settings" ON public."restaurant_exclusive_designs"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('draft_settings', 'published_settings');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "details", "mode_config", "demo_history", "menu_draft" ON public."onboarding_cases"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('details', 'mode_config', 'demo_history', 'menu_draft');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "terms", "issued_assets" ON public."contracts"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('terms', 'issued_assets');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "config_snapshot" ON public."order_promotions"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('config_snapshot');

CREATE TRIGGER food_library_media_fence
  BEFORE INSERT OR UPDATE OF "price_options" ON public."menu_import_products"
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_shared_path('price_options');

-- A deleted path is never reused, even if the file has already been removed.
CREATE FUNCTION public.food_library_reject_deleted_asset_path()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $reserved$
BEGIN
  IF EXISTS (SELECT 1 FROM public.food_image_deletions
    WHERE asset_path = lower(NEW.asset_path) OR image_id = NEW.id) THEN
    RAISE EXCEPTION 'Food library deleted identity is reserved'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$reserved$;
REVOKE ALL ON FUNCTION public.food_library_reject_deleted_asset_path() FROM PUBLIC;
CREATE TRIGGER food_library_deleted_identity_fence
  BEFORE INSERT OR UPDATE OF asset_path, id ON public.food_image_assets
  FOR EACH ROW EXECUTE FUNCTION public.food_library_reject_deleted_asset_path();
