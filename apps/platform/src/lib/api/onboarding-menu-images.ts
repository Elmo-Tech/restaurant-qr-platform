import { PLATFORM_API } from "./config";
import { platformFetch } from "./client";
import { ApiError } from "./errors";
import type { MenuImageRef, OnboardingCase } from "./onboarding";
import type { MenuImageLimits } from "../onboarding-menu-images";
import { menuImagePreviewPath } from "../onboarding-menu-images";

/** Client of the onboarding menu workspace image routes (contract: docs/02-technical/ONBOARDING_V2_MENU_WORKSPACE.md §3). */

export interface StagedMenuImage {
  id: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  expiresAt: string;
  previewPath: string;
}

export interface StagedMenuImageStatus extends StagedMenuImage {
  /** Entities of the SAVED draft that reference the image; empty = unused. */
  paths: string[];
  /** Present only after the menu was committed: the bytes are gone everywhere (replace or omit it). */
  unavailable?: boolean;
}

export type LibraryRefStatus = "AVAILABLE" | "REVISION_CHANGED" | "UNAVAILABLE";

export interface LibraryRefState {
  imageId: string;
  revision: number;
  status: LibraryRefStatus;
  currentRevision?: number;
  name?: string;
  previewPath?: string;
  paths: string[];
}

export interface MenuImageOverview {
  limits: MenuImageLimits;
  staged: StagedMenuImageStatus[];
  library: LibraryRefState[];
}

export interface FoodImageCandidate {
  imageId: string;
  revision: number;
  name: string;
  previewPath: string;
}

export interface SuggestionRowInput {
  rowId: string;
  kind: "PRODUCT" | "CATEGORY";
  names: string[];
  descriptions?: string[];
  categoryNames?: string[];
}

const base = (caseId: string) => `/onboarding-cases/${encodeURIComponent(caseId)}/menu-images`;

export const getMenuImages = (caseId: string) => platformFetch<{ data: MenuImageOverview }>(base(caseId)).then((r) => r.data);

export function uploadMenuImage(caseId: string, file: File): Promise<StagedMenuImage> {
  const body = new FormData();
  body.append("image", file);
  return platformFetch<{ data: StagedMenuImage }>(base(caseId), { method: "POST", body }).then((r) => r.data);
}

export const deleteMenuImage = (caseId: string, imageId: string) =>
  platformFetch<{ data: { removed: boolean } }>(`${base(caseId)}/${encodeURIComponent(imageId)}`, { method: "DELETE" });

/** Explicit operator decision for an unavailable image of a published menu (recovery only). */
export const resolveUnavailableMenuImage = (
  caseId: string,
  imageId: string,
  revision: number,
  decision: { action: "OMIT" } | { action: "REPLACE"; replacementImageId: string },
) =>
  platformFetch<{ data: OnboardingCase }>(`${base(caseId)}/${encodeURIComponent(imageId)}/resolve`, {
    method: "POST",
    body: { revision, ...decision },
  }).then((r) => r.data);

export const suggestMenuImages = (caseId: string, rows: SuggestionRowInput[]) =>
  platformFetch<{ data: { rows: { rowId: string; candidates: FoodImageCandidate[] }[] } }>(`${base(caseId)}/suggestions`, {
    method: "POST",
    body: { rows },
  }).then((r) => r.data.rows);

export function browseFoodLibrary(caseId: string, input: { query: string; limit: number; offset: number }) {
  const params = new URLSearchParams({ limit: String(input.limit), offset: String(input.offset) });
  if (input.query.trim()) params.set("query", input.query.trim());
  return platformFetch<{ data: { items: FoodImageCandidate[]; total: number } }>(`${base(caseId)}/library?${params.toString()}`).then((r) => r.data);
}

/** Authenticated image bytes (the Platform session cookie is sent); the caller turns them into an object URL. */
export async function fetchMenuImageBlob(caseId: string, ref: MenuImageRef, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(`${PLATFORM_API}${menuImagePreviewPath(caseId, ref)}`, { credentials: "include", signal });
  if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null));
  const type = response.headers.get("content-type") ?? "";
  if (!type.startsWith("image/")) throw new ApiError(502, null);
  return response.blob();
}
