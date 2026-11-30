import { platformFetch } from "./client";
import { PLATFORM_API } from "./config";
import { ApiError } from "./errors";

export type FoodSector =
  "RESTAURANT" | "CAFE" | "SWEETS" | "BUTCHER" | "HOME_FOOD";
export type FoodPresentation =
  "UNSPECIFIED" | "RAW" | "COOKED" | "READY_TO_SERVE";
export type FoodImageStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export interface FoodTag {
  id: string;
  code: string;
  group: string;
  nameAr: string;
  nameEn: string;
  nameIt: string;
}
export interface FoodTaxonomyLabel {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  nameIt: string;
  sortOrder: number;
}
export interface FoodImageSubcategory extends FoodTaxonomyLabel {
  categoryId: string;
}
export interface FoodImageCategory extends FoodTaxonomyLabel {
  groupId: string;
}
export interface FoodTaxonomyGroup extends FoodTaxonomyLabel {
  categories: (FoodImageCategory & { subcategories: FoodImageSubcategory[] })[];
}
export interface FoodImageAsset {
  id: string;
  name: string;
  nameAr: string | null;
  nameEn: string | null;
  nameIt: string | null;
  revision: number;
  taxonomyManaged: boolean;
  categoryId: string | null;
  subcategoryId: string | null;
  group: FoodTaxonomyLabel | null;
  category: FoodImageCategory | null;
  subcategory: FoodImageSubcategory | null;
  originalFilename: string;
  assetPath: string;
  status: FoodImageStatus;
  presentation: FoodPresentation;
  sectors: FoodSector[];
  tags: FoodTag[];
  reviewedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
}
export interface ImagePage {
  items: FoodImageAsset[];
  total: number;
  page: number;
  pageSize: number;
}
export interface ImageFilters {
  search?: string;
  status?: FoodImageStatus | "";
  groupId?: string;
  categoryId?: string;
  subcategoryId?: string;
  classification?: "CLASSIFIED" | "UNCLASSIFIED" | "";
  tagIds?: string[];
  page?: number;
  pageSize?: number;
}
const queryString = (params: Record<string, string | number | undefined>) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return query.toString();
};

export const listFoodImages = async (filters: ImageFilters = {}) => {
  const qs = queryString({
    search: filters.search,
    status: filters.status,
    groupId: filters.groupId,
    categoryId: filters.categoryId,
    subcategoryId: filters.subcategoryId,
    classification: filters.classification,
    tagIds: filters.tagIds?.join(","),
    page: filters.page,
    pageSize: filters.pageSize,
  });
  return (
    await platformFetch<{ data: ImagePage }>(
      "/food-images" + (qs ? "?" + qs : ""),
    )
  ).data;
};
export const listFoodTags = async (search: string, limit = 25) =>
  (
    await platformFetch<{ data: FoodTag[] }>(
      "/food-tags?" + queryString({ search, limit }),
    )
  ).data;
export const suggestFoodTags = async (name: string) =>
  (
    await platformFetch<{ data: FoodTag[] }>(
      "/food-tags/suggest?" + queryString({ name }),
    )
  ).data;
export const getFoodImage = async (id: string) =>
  (
    await platformFetch<{ data: FoodImageAsset }>(
      "/food-images/" + encodeURIComponent(id),
    )
  ).data;
export const foodImagePreviewUrl = (id: string) =>
  PLATFORM_API + "/food-images/" + encodeURIComponent(id) + "/preview";

export async function uploadFoodImage(file: File) {
  const form = new FormData();
  form.append("image", file);
  const response = await fetch(PLATFORM_API + "/food-images/upload", {
    method: "POST",
    credentials: "include",
    body: form,
  });
  const parsed: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, parsed);
  return (parsed as { data: { image: FoodImageAsset; suggestions: FoodTag[] } })
    .data;
}

export interface FoodImageRevision {
  id: string;
  expectedRevision: number;
}
export interface FoodImageMetadata {
  expectedRevision: number;
  name: string;
  nameAr: string | null;
  nameEn: string | null;
  nameIt: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  tagIds: string[];
}
export interface FoodImageBulkMetadata {
  images: FoodImageRevision[];
  categoryId?: string | null;
  subcategoryId?: string | null;
  addTagIds?: string[];
  removeTagIds?: string[];
}
export const getFoodTaxonomy = async () =>
  (await platformFetch<{ data: FoodTaxonomyGroup[] }>("/food-images/taxonomy"))
    .data;
export const saveFoodImageMetadata = async (
  id: string,
  body: FoodImageMetadata,
) =>
  (
    await platformFetch<{ data: FoodImageAsset }>(
      "/food-images/" + encodeURIComponent(id) + "/metadata",
      { method: "PATCH", body },
    )
  ).data;
export const bulkEditFoodImages = async (body: FoodImageBulkMetadata) =>
  (
    await platformFetch<{ data: { updated: number } }>(
      "/food-images/taxonomy-bulk-apply",
      { method: "POST", body },
    )
  ).data;
export const approveAndPublishFoodImages = async (
  images: FoodImageRevision[],
) =>
  (
    await platformFetch<{ data: { published: number } }>(
      "/food-images/approve-and-publish",
      { method: "POST", body: { images } },
    )
  ).data;
export const bulkArchiveFoodImages = async (images: FoodImageRevision[]) =>
  (
    await platformFetch<{ data: { archived: number } }>(
      "/food-images/bulk-archive",
      { method: "POST", body: { images } },
    )
  ).data;
export const bulkRestoreFoodImages = async (images: FoodImageRevision[]) =>
  (
    await platformFetch<{ data: { restored: number } }>(
      "/food-images/bulk-restore",
      { method: "POST", body: { images } },
    )
  ).data;

export interface PendingFoodImageDeletion {
  imageId: string;
  name: string;
  requestedAt: string;
}
interface FoodImageDeletionResult {
  id: string;
  cleanupPending: boolean;
}
export const listPendingFoodImageDeletions = async () =>
  (
    await platformFetch<{ data: PendingFoodImageDeletion[] }>(
      "/food-images/pending-deletions",
    )
  ).data;
export const permanentlyDeleteFoodImage = async (image: FoodImageRevision) =>
  (
    await platformFetch<{ data: FoodImageDeletionResult }>(
      "/food-images/" + encodeURIComponent(image.id) + "/permanent-delete",
      {
        method: "POST",
        body: { expectedRevision: image.expectedRevision, confirmation: "DELETE" },
      },
    )
  ).data;
export const retryFoodImageCleanup = async (id: string) =>
  (
    await platformFetch<{ data: FoodImageDeletionResult }>(
      "/food-images/" + encodeURIComponent(id) + "/retry-delete-cleanup",
      { method: "POST", body: {} },
    )
  ).data;

export const FOOD_TAG_GROUPS = [
  "PROTEIN",
  "CUT",
  "DISH",
  "HOME",
  "DESSERT",
  "DRINK",
  "INGREDIENT",
  "PREPARATION",
  "SAUCE",
  "BAKERY",
  "PORTION",
] as const;
export type FoodTagGroup = (typeof FOOD_TAG_GROUPS)[number];
export interface FoodTagRecord extends FoodTag {
  group: FoodTagGroup;
  imageCount: number;
  updatedAt: string;
  aliases: { ar: string[]; en: string[]; it: string[] };
}
export interface FoodTagWrite {
  code: string;
  group: FoodTagGroup;
  nameAr: string;
  nameEn: string;
  nameIt: string;
  aliasesAr: string[];
  aliasesEn: string[];
  aliasesIt: string[];
}
export interface FoodTagCatalog {
  items: FoodTagRecord[];
  total: number;
  page: number;
  pageSize: number;
}
export async function listTagCatalog(
  filters: {
    search?: string;
    group?: FoodTagGroup | "";
    page?: number;
    pageSize?: number;
  } = {},
): Promise<FoodTagCatalog> {
  const params = queryString({
    search: filters.search,
    group: filters.group,
    page: filters.page,
    pageSize: filters.pageSize,
  });
  return (
    await platformFetch<{ data: FoodTagCatalog }>(
      "/food-tags/catalog?" + params,
    )
  ).data;
}
export const createFoodTag = async (
  input: FoodTagWrite,
): Promise<FoodTagRecord> =>
  (
    await platformFetch<{ data: FoodTagRecord }>("/food-tags", {
      method: "POST",
      body: input,
    })
  ).data;
export const updateFoodTag = async (
  id: string,
  input: FoodTagWrite,
): Promise<FoodTagRecord> =>
  (
    await platformFetch<{ data: FoodTagRecord }>(
      "/food-tags/" + encodeURIComponent(id),
      {
        method: "PATCH",
        body: input,
      },
    )
  ).data;
