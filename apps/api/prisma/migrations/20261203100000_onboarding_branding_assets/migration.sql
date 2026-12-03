-- Onboarding V2 — restaurant branding (logo / cover) staged on an onboarding case before the restaurant exists
-- (docs/02-technical/ONBOARDING_V2_BRANDING.md). ADDITIVE ONLY: two enums and one table. No existing table,
-- column, index or row is changed; `restaurants.logo_asset_path` / `cover_asset_path` stay the single source of the
-- final (public) media paths and are written only by the provisioning ATTACH step (and, as before, by Staff).
--
-- One ACTIVE (STAGED or ATTACHED) asset per case + kind. Replacement / removal / expiry / cancellation move a row to
-- DISCARDED (a durable cleanup record: the staged file, and a copied-but-never-committed final file, are removed by the
-- cleanup sweep and `files_cleaned_at` is then stamped). The table never stores a client-supplied name, path or URL:
-- the staged file is `<id>.<ext>` in a private directory and the final file is `/media/<id>.<ext>`, both derived from
-- the server-generated `id` and the validated `content_type`.
--
-- Rollback (nothing else references this table; staged files live in `<UPLOAD_LOCAL_DIR>/.onboarding-staging`):
--   DROP TABLE "onboarding_case_assets"; DROP TYPE "onboarding_asset_status"; DROP TYPE "onboarding_asset_kind";
-- Files already attached to restaurants are ordinary `/media/<uuid>.<ext>` files owned by the restaurant row.

CREATE TYPE "onboarding_asset_kind" AS ENUM ('LOGO', 'COVER');

CREATE TYPE "onboarding_asset_status" AS ENUM ('STAGED', 'ATTACHED', 'DISCARDED');

CREATE TABLE "onboarding_case_assets" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "kind" "onboarding_asset_kind" NOT NULL,
    "status" "onboarding_asset_status" NOT NULL DEFAULT 'STAGED',
    "content_type" VARCHAR(16) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "staged_by_admin_id" UUID,
    "staged_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "attached_at" TIMESTAMPTZ,
    "attached_restaurant_id" UUID,
    "discarded_at" TIMESTAMPTZ,
    -- REPLACED | REMOVED | EXPIRED | CASE_CANCELLED | CASE_DELIVERED | OWNER_VALUE_EXISTS | FILE_MISSING
    "discard_reason" VARCHAR(24),
    -- Set once every file this row may own has been removed (staged file; for DISCARDED also an unreferenced final copy).
    "files_cleaned_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "onboarding_case_assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "onboarding_case_assets_content_type_check" CHECK ("content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "onboarding_case_assets_size_check" CHECK ("size_bytes" BETWEEN 1 AND 5242880),
    CONSTRAINT "onboarding_case_assets_dimensions_check" CHECK ("width" BETWEEN 1 AND 6000 AND "height" BETWEEN 1 AND 6000),
    CONSTRAINT "onboarding_case_assets_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "onboarding_case_assets_expiry_check" CHECK ("expires_at" > "staged_at"),
    -- The lifecycle columns always agree with the status.
    CONSTRAINT "onboarding_case_assets_state_check" CHECK (
        ("status" = 'STAGED' AND "attached_at" IS NULL AND "discarded_at" IS NULL AND "discard_reason" IS NULL AND "files_cleaned_at" IS NULL)
        OR ("status" = 'ATTACHED' AND "attached_at" IS NOT NULL AND "discarded_at" IS NULL AND "discard_reason" IS NULL)
        OR ("status" = 'DISCARDED' AND "discarded_at" IS NOT NULL AND "discard_reason" IS NOT NULL AND "attached_at" IS NULL)
    )
);

-- At most ONE active asset per case and kind: a replacement atomically moves the old row to DISCARDED in the same
-- transaction that inserts the new STAGED row (both under the case row lock).
CREATE UNIQUE INDEX "onboarding_case_assets_active_key" ON "onboarding_case_assets"("case_id", "kind")
    WHERE "status" IN ('STAGED', 'ATTACHED');
CREATE INDEX "onboarding_case_assets_case_id_idx" ON "onboarding_case_assets"("case_id");
CREATE INDEX "onboarding_case_assets_status_expires_at_idx" ON "onboarding_case_assets"("status", "expires_at");
-- Rows waiting for the cleanup sweep.
CREATE INDEX "onboarding_case_assets_cleanup_idx" ON "onboarding_case_assets"("status") WHERE "files_cleaned_at" IS NULL;

-- Deleting a case (never done by the application) removes its rows; the sweep removes any leftover private file.
-- An admin / restaurant removal only clears the reference.
ALTER TABLE "onboarding_case_assets" ADD CONSTRAINT "onboarding_case_assets_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "onboarding_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "onboarding_case_assets" ADD CONSTRAINT "onboarding_case_assets_staged_by_admin_id_fkey" FOREIGN KEY ("staged_by_admin_id") REFERENCES "platform_admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "onboarding_case_assets" ADD CONSTRAINT "onboarding_case_assets_attached_restaurant_id_fkey" FOREIGN KEY ("attached_restaurant_id") REFERENCES "restaurants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A global Platform table: never exposed through Staff / Guest APIs; Platform session + Origin checks live in NestJS.
ALTER TABLE "onboarding_case_assets" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "onboarding_case_assets" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "onboarding_case_assets" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "onboarding_case_assets" FROM authenticated;
  END IF;
END $$;
