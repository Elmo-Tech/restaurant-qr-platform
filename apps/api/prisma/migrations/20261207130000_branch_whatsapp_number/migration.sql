-- Additive and nullable: every existing Branch keeps NULL and therefore keeps routing WhatsApp
-- orders to the Restaurant's own whatsapp_number. No backfill, no default, no table rewrite.
-- The CHECK mirrors the API normalization of an international WhatsApp number ("+" and 6-15 digits);
-- NULL satisfies it, so it never constrains the existing rows.
ALTER TABLE "branches" ADD COLUMN "whatsapp_number" TEXT;

ALTER TABLE "branches"
  ADD CONSTRAINT "branches_whatsapp_number_international_check"
  CHECK ("whatsapp_number" IS NULL OR "whatsapp_number" ~ '^\+[0-9]{6,15}$');
