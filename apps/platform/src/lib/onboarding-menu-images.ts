import { ApiError, isNetworkFailure } from "./api/errors";
import type { MenuImageRef } from "./api/onboarding";
import type { MessageKey } from "./i18n/messages";

/** Pure helpers for the staged / food-library images of the onboarding menu workspace (no network, no React). */

/** What the API accepts (`GET /menu-images` returns the live values; these are used until it answers). */
export interface MenuImageLimits {
  maxBytes: number;
  mimeTypes: string[];
  maxDimension: number;
  maxImages: number;
  maxTotalBytes: number;
  retentionDays: number;
}

export const DEFAULT_IMAGE_LIMITS: MenuImageLimits = {
  maxBytes: 5 * 1024 * 1024,
  mimeTypes: ["image/jpeg", "image/png", "image/webp"],
  maxDimension: 6000,
  maxImages: 60,
  maxTotalBytes: 100 * 1024 * 1024,
  retentionDays: 7,
};

/** Path of an image's authenticated preview, relative to the Platform API base. Built from ids, never from stored paths. */
export function menuImagePreviewPath(caseId: string, ref: MenuImageRef): string {
  return ref.source === "STAGED"
    ? `/onboarding-cases/${encodeURIComponent(caseId)}/menu-images/${encodeURIComponent(ref.imageId)}/preview`
    : `/food-images/${encodeURIComponent(ref.imageId)}/preview`;
}

export const imageRefKey = (ref: MenuImageRef | null | undefined): string | null =>
  ref ? (ref.source === "STAGED" ? `S:${ref.imageId}` : `L:${ref.imageId}:${ref.revision}`) : null;

export const sameImage = (a: MenuImageRef | null | undefined, b: MenuImageRef | null | undefined) => imageRefKey(a) === imageRefKey(b);

/** A cheap pre-check of an operator's file; the API still checks type signature, size and dimensions. */
export function imageFileProblem(file: Pick<File, "size" | "type">, limits: MenuImageLimits): MessageKey | null {
  if (file.size === 0) return "onboarding.menuWorkspace.image.error.empty";
  if (!limits.mimeTypes.includes(file.type)) return "onboarding.menuWorkspace.image.error.type";
  if (file.size > limits.maxBytes) return "onboarding.menuWorkspace.image.error.size";
  return null;
}

const IMAGE_ERROR = new Map<string, MessageKey>([
  ["IMAGE_REQUIRED", "onboarding.menuWorkspace.image.error.empty"],
  ["INVALID_IMAGE_TYPE", "onboarding.menuWorkspace.image.error.type"],
  ["IMAGE_TOO_LARGE", "onboarding.menuWorkspace.image.error.size"],
  ["IMAGE_UNREADABLE", "onboarding.menuWorkspace.image.error.unreadable"],
  ["IMAGE_DIMENSIONS_TOO_LARGE", "onboarding.menuWorkspace.image.error.dimensions"],
  ["ONBOARDING_MENU_IMAGE_QUOTA", "onboarding.menuWorkspace.image.error.quota"],
  ["ONBOARDING_NOT_EDITABLE", "onboarding.menuWorkspace.image.error.notEditable"],
  ["ONBOARDING_MENU_IMAGE_NOT_FOUND", "onboarding.menuWorkspace.image.error.notFound"],
  ["ONBOARDING_MENU_IMAGE_IN_USE", "onboarding.menuWorkspace.image.error.inUse"],
  ["FOOD_IMAGE_MATCHING_UNAVAILABLE", "onboarding.menuWorkspace.library.error.unavailable"],
]);

/** The message for a failed upload / delete / suggestion / library request. */
export function menuImageErrorKey(caught: unknown): MessageKey {
  if (isNetworkFailure(caught)) return "common.unreachable";
  if (caught instanceof ApiError) {
    if (caught.status === 401) return "onboarding.error.sessionExpired";
    if (caught.code === "CSRF_VALIDATION_FAILED") return "onboarding.error.requestRejected";
    const mapped = caught.code ? IMAGE_ERROR.get(caught.code) : undefined;
    if (mapped) return mapped;
  }
  return "onboarding.menuWorkspace.image.error.generic";
}

const SAVE_IMAGE_ERROR = new Map<string, MessageKey>([
  ["ONBOARDING_MENU_IMAGE_INVALID", "onboarding.menuWorkspace.error.imageInvalid"],
  ["ONBOARDING_MENU_IMAGE_REPLACE_UNCONFIRMED", "onboarding.menuWorkspace.error.replaceUnconfirmed"],
  ["ONBOARDING_MENU_IMAGE_UNAVAILABLE", "onboarding.menuWorkspace.error.imageUnavailable"],
]);

/** Image-specific reasons a draft save was refused; `null` for every other failure (the wizard's own mapping applies). */
export const menuSaveErrorKey = (caught: unknown): MessageKey | null =>
  caught instanceof ApiError && caught.code ? SAVE_IMAGE_ERROR.get(caught.code) ?? null : null;

/** Draft paths of a refused save (shape problems or rejected image references), so the editor can mark the items. */
export function menuSaveProblems(caught: unknown): string[] {
  if (!(caught instanceof ApiError) || caught.status !== 400) return [];
  return caught.code === "ONBOARDING_INPUT_INVALID" || caught.code === "ONBOARDING_MENU_IMAGE_INVALID" ? caught.problems : [];
}

export type ImageIssue = "REVISION_CHANGED" | "UNAVAILABLE" | "EXPIRED";

/**
 * Whether a saved image reference would block publication: a library image whose revision changed or that is no
 * longer eligible, or a staged image that expired. Only references the server has reported on are judged.
 */
export function imageIssue(
  ref: MenuImageRef | null | undefined,
  overview: { staged: readonly { id: string; expiresAt: string }[]; library: readonly { imageId: string; revision: number; status: string }[] } | null,
  now: number,
): ImageIssue | null {
  if (!ref || !overview) return null;
  if (ref.source === "STAGED") {
    const staged = overview.staged.find((entry) => entry.id === ref.imageId);
    return !staged || Date.parse(staged.expiresAt) <= now ? "EXPIRED" : null;
  }
  const entry = overview.library.find((candidate) => candidate.imageId === ref.imageId && candidate.revision === ref.revision);
  if (!entry || entry.status === "AVAILABLE") return null;
  return entry.status === "REVISION_CHANGED" ? "REVISION_CHANGED" : "UNAVAILABLE";
}

/** A new draft-local key: valid for the API (`[A-Za-z0-9_-]{1,40}`) and unique across the draft. */
export function newDraftKey(prefix: "m" | "c" | "p", random: () => string = () => globalThis.crypto.randomUUID()): string {
  return `${prefix}-${random()}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
}
