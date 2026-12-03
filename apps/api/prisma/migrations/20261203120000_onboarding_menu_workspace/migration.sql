-- Forward-only, additive: operator images staged per onboarding case for the menu workspace.
-- The draft (onboarding_cases.menu_draft) stores only opaque references to these rows or to food library images.
-- No existing table, column, function or trigger is changed.
CREATE TABLE "onboarding_case_menu_images" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "mime_type" VARCHAR(40) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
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
