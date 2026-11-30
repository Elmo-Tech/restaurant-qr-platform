-- Forward-only: allow explicitly authorized canonical Product/Category
-- assignments while preserving every existing trigger and deletion reservation.
-- No data changes, physical media changes or new product/category columns.
CREATE OR REPLACE FUNCTION public.food_library_reject_shared_path()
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
  candidate record;
  canonical text;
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
    canonical := '/media/' || filename;
    IF EXISTS (SELECT 1 FROM public.food_image_deletions WHERE asset_path = canonical) THEN
      RAISE EXCEPTION 'Food library media identity is reserved' USING ERRCODE = '23514';
    END IF;
    -- Lock the owner until the referring row commits. Archive, metadata
    -- revision changes and hard deletion must acquire a conflicting row lock.
    SELECT id, status, revision, taxonomy_managed, category_id, reviewed_at,
           reviewed_by_admin_id, published_at
      INTO candidate FROM public.food_image_assets
      WHERE asset_path = canonical FOR SHARE;
    IF FOUND THEN
      IF TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME IN ('products', 'categories')
         AND new_text = ' ' || canonical
         AND candidate.status = 'PUBLISHED'
         AND candidate.taxonomy_managed AND candidate.category_id IS NOT NULL
         AND candidate.reviewed_at IS NOT NULL AND candidate.reviewed_by_admin_id IS NOT NULL
         AND candidate.published_at IS NOT NULL
         AND current_setting('wayta.food_library_assignment', true) =
             canonical || ':' || candidate.revision::text
         AND EXISTS (SELECT 1 FROM public.food_image_tags WHERE image_id = candidate.id)
      THEN
        CONTINUE;
      END IF;
      RAISE EXCEPTION 'Food library media assignment is not authorized'
        USING ERRCODE = '23514';
    END IF;
    -- A concurrent archived deletion may have committed while the lock
    -- above waited. Never treat a newly reserved identity as a tenant path.
    IF EXISTS (SELECT 1 FROM public.food_image_deletions WHERE asset_path = canonical) THEN
      RAISE EXCEPTION 'Food library media identity is reserved' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$guard$;
REVOKE ALL ON FUNCTION public.food_library_reject_shared_path() FROM PUBLIC;


-- Ordinary cleanup must fail closed for live owners, reserved identities and
-- any persisted reference. The same conservative reference scan is used by
-- permanent deletion; there is no public or tenant-provided unlink endpoint.
CREATE FUNCTION public.food_library_tenant_cleanup_allowed(p_path text, p_filename text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $cleanup$
  SELECT NOT EXISTS (SELECT 1 FROM public.food_image_assets WHERE asset_path = lower(p_path))
     AND NOT EXISTS (SELECT 1 FROM public.food_image_deletions WHERE asset_path = lower(p_path))
     AND NOT public.food_library_path_in_use(p_filename);
$cleanup$;
REVOKE ALL ON FUNCTION public.food_library_tenant_cleanup_allowed(text, text) FROM PUBLIC;

-- The special physical cleanup route only accepts a committed, exact receipt.
CREATE FUNCTION public.food_library_receipt_cleanup_allowed(
  p_path text, p_mime text, p_size integer, p_sha text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $receipt$
  SELECT EXISTS (SELECT 1 FROM public.food_image_deletions
      WHERE asset_path = p_path AND mime_type = p_mime AND size_bytes = p_size
        AND sha256 = p_sha AND completed_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.food_image_assets WHERE asset_path = p_path)
     AND NOT public.food_library_path_in_use(substr(p_path, length('/media/') + 1));
$receipt$;
REVOKE ALL ON FUNCTION public.food_library_receipt_cleanup_allowed(text, text, integer, text) FROM PUBLIC;
