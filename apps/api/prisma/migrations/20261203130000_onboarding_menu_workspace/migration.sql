-- Forward-only, additive: operator images staged per onboarding case for the menu workspace.
-- The draft (onboarding_cases.menu_draft) stores only opaque references to these rows or to food library images.
-- No existing table, column, function or trigger is changed. RLS is enabled and PUBLIC / anon / authenticated are revoked (like every onboarding table).
CREATE TABLE "onboarding_case_menu_images" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "mime_type" VARCHAR(40) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    -- One-use marker: only fresh uploads made in published-image recovery may become replacements.
    "recovery_only" BOOLEAN NOT NULL DEFAULT FALSE,
    "created_by_admin_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "onboarding_case_menu_images_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "onboarding_case_menu_images_mime_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "onboarding_case_menu_images_size_check" CHECK ("size_bytes" BETWEEN 1 AND 5242880),
    CONSTRAINT "onboarding_case_menu_images_dimensions_check" CHECK ("width" > 0 AND "height" > 0),
    CONSTRAINT "onboarding_case_menu_images_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);

CREATE INDEX "onboarding_case_menu_images_case_id_idx" ON "onboarding_case_menu_images"("case_id");
CREATE INDEX "onboarding_case_menu_images_expires_at_idx" ON "onboarding_case_menu_images"("expires_at");

ALTER TABLE "onboarding_case_menu_images"
    ADD CONSTRAINT "onboarding_case_menu_images_case_id_fkey"
    FOREIGN KEY ("case_id") REFERENCES "onboarding_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A global Platform table (same posture as onboarding_cases / onboarding_case_assets): never exposed through Staff /
-- Guest APIs; Platform session + Origin checks live in NestJS. Defence in depth for Supabase-style roles.
ALTER TABLE "onboarding_case_menu_images" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "onboarding_case_menu_images" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "onboarding_case_menu_images" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "onboarding_case_menu_images" FROM authenticated;
  END IF;
END $$;
