import type { MessageKey } from "./i18n/messages";

/**
 * Client-side HINTS for the onboarding branding step. They mirror the server limits only to give instant feedback;
 * the API (MIME + file signature + size + dimensions + decode, never SVG) stays authoritative.
 * Server rules: apps/api/src/storage/image-file-validator.ts and onboarding-branding.ts.
 */
export type BrandingKind = "logo" | "cover";
export const BRANDING_KINDS: readonly BrandingKind[] = ["logo", "cover"];

export const BRANDING_MAX_BYTES = 5 * 1024 * 1024;
/** SVG is deliberately absent (V1 never accepts user SVG). */
export const BRANDING_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const BRANDING_ACCEPT = BRANDING_MIME_TYPES.join(",");
export const BRANDING_MAX_DIMENSION = 6000;
export const COVER_MIN_WIDTH = 800;
export const COVER_MIN_HEIGHT = 300;
export const COVER_MIN_RATIO = 1.3;
export const COVER_MAX_RATIO = 3.2;

type FileFacts = { type: string; size: number };

/** Type / empty / size problems that can be known from the file object alone. */
export function brandingFileProblem(file: FileFacts): MessageKey | null {
  if (!(BRANDING_MIME_TYPES as readonly string[]).includes(file.type)) return "onboarding.branding.error.type";
  if (file.size <= 0) return "onboarding.branding.error.empty";
  if (file.size > BRANDING_MAX_BYTES) return "onboarding.branding.error.size";
  return null;
}

/** Dimension problems, known once the browser has decoded the picture. */
export function brandingDimensionProblem(kind: BrandingKind, width: number, height: number): MessageKey | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return "onboarding.branding.error.unreadable";
  if (width > BRANDING_MAX_DIMENSION || height > BRANDING_MAX_DIMENSION) return "onboarding.branding.error.dimensionsLarge";
  if (kind === "logo") return null;
  if (width < COVER_MIN_WIDTH || height < COVER_MIN_HEIGHT) return "onboarding.branding.error.coverSmall";
  const ratio = width / height;
  return ratio < COVER_MIN_RATIO || ratio > COVER_MAX_RATIO ? "onboarding.branding.error.coverRatio" : null;
}

const SERVER_ERROR = new Map<string, MessageKey>([
  ["INVALID_IMAGE_TYPE", "onboarding.branding.error.type"],
  ["IMAGE_REQUIRED", "onboarding.branding.error.empty"],
  ["IMAGE_TOO_LARGE", "onboarding.branding.error.size"],
  ["IMAGE_UNREADABLE", "onboarding.branding.error.unreadable"],
  ["IMAGE_DIMENSIONS_TOO_LARGE", "onboarding.branding.error.dimensionsLarge"],
  ["COVER_IMAGE_DIMENSIONS_TOO_LARGE", "onboarding.branding.error.dimensionsLarge"],
  ["COVER_IMAGE_TOO_SMALL", "onboarding.branding.error.coverSmall"],
  ["COVER_IMAGE_INVALID_ASPECT_RATIO", "onboarding.branding.error.coverRatio"],
  ["ONBOARDING_NOT_EDITABLE", "onboarding.branding.error.locked"],
  ["ONBOARDING_BRANDING_NOT_FOUND", "onboarding.branding.error.gone"],
  ["ONBOARDING_BRANDING_AVAILABLE", "onboarding.branding.error.available"],
  ["ONBOARDING_BRANDING_STORAGE_UNAVAILABLE", "onboarding.branding.error.storage"],
]);

/** The message for a stable server error code; anything unknown (or a network failure) is a generic retry message. */
export function brandingErrorKey(code: string | null | undefined): MessageKey {
  return (code ? SERVER_ERROR.get(code) : undefined) ?? "onboarding.branding.error.generic";
}

/** Every message key this module can return, for the i18n parity contract test. */
export const BRANDING_ERROR_KEYS: readonly MessageKey[] = [
  ...new Set<MessageKey>([...SERVER_ERROR.values(), "onboarding.branding.error.generic", "onboarding.branding.error.empty"]),
];

/** `1.5 MB` / `320 KB` for the file facts line (Latin digits; the unit follows the console language). */
export function brandingSizeParts(bytes: number): { value: number; unit: "KB" | "MB" } {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? { value: Math.round(mb * 10) / 10, unit: "MB" } : { value: Math.max(1, Math.round(bytes / 1024)), unit: "KB" };
}
