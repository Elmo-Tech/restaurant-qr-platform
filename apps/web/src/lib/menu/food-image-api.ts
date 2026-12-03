import { apiFetch } from '../api/client';

export type ImageTargetKind = 'PRODUCT' | 'CATEGORY';

export interface FoodImageCandidate {
  imageId: string;
  expectedRevision: number;
  assetPath: string;
  manual?: boolean;
  upload?: boolean;
}

export interface FoodImageSuggestionRow {
  rowId: string;
  contextKey: string;
  candidates: FoodImageCandidate[];
}

export interface FoodImageSelection {
  rowId: string;
  imageId: string;
  expectedRevision: number;
  contextKey: string;
  manual?: boolean;
  upload?: boolean;
}

export interface FoodImageQuery {
  kind: ImageTargetKind;
  names: string[];
  descriptions?: string[];
  categoryId?: string;
}

export type ChosenFoodImage = FoodImageCandidate & { contextKey: string };

const base = (restaurantId: string) => `/restaurants/${restaurantId}/food-image-suggestions`;

export async function suggestFoodImages(restaurantId: string, query: FoodImageQuery, signal?: AbortSignal) {
  const response = await apiFetch<{ data: FoodImageSuggestionRow }>(base(restaurantId), {
    method: 'POST', body: query, signal,
  });
  return response.data;
}

export async function assignFoodImage(
  restaurantId: string,
  kind: ImageTargetKind,
  entityId: string,
  choice: ChosenFoodImage,
  expectedCurrentImageAssetPath: string | null,
): Promise<{ assetPath: string }> {
  const response = await apiFetch<{ data: { assetPath: string } }>(`${base(restaurantId)}/${kind}/${entityId}`, {
    method: 'PUT',
    body: {
      imageId: choice.imageId,
      expectedRevision: choice.expectedRevision,
      contextKey: choice.contextKey,
      ...(choice.manual ? { manual: true } : {}),
      expectedCurrentImageAssetPath,
    },
  });
  return response.data;
}

export type PickerSource =
  | { restaurantId: string; editor: FoodImageQuery }
  | { restaurantId: string; importId: string; rowId: string };

export interface PickerQuery {
  mode: 'ALTERNATIVES' | 'LIBRARY';
  page?: number;
  search?: string;
  groupId?: string;
  categoryId?: string;
  subcategoryId?: string;
  tagIds?: string[];
}

export interface PickerCandidate extends FoodImageCandidate {
  name: string;
  tier: 'EXACT' | 'CONTEXTUAL' | 'CATEGORY' | 'LIBRARY';
  manual: true;
}

export interface StagedUpload extends FoodImageCandidate {
  rowId: string;
  contextKey: string;
  upload: true;
  manual: true;
  needsReview?: boolean;
}

export interface PickerPage {
  contextKey: string;
  page: number;
  hasMore: boolean;
  candidates: PickerCandidate[];
  stagedUpload?: StagedUpload;
}

export interface PickerLabel { id: string; nameAr: string; nameEn: string; nameIt: string }
export interface PickerOptions {
  groups: PickerLabel[];
  categories: (PickerLabel & { groupId: string })[];
  subcategories: (PickerLabel & { categoryId: string })[];
  tags: PickerLabel[];
}

export async function getPickerOptions(restaurantId: string, signal?: AbortSignal) {
  return (await apiFetch<{data: PickerOptions}>(base(restaurantId) + '/picker-options', { signal })).data;
}

export async function getPickerPage(source: PickerSource, picker: PickerQuery, signal?: AbortSignal) {
  const url = 'editor' in source ? base(source.restaurantId) + '/picker'
    : `/restaurants/${source.restaurantId}/menu-imports/${source.importId}/images/${source.rowId}/picker`;
  return (await apiFetch<{ data: PickerPage }>(url, {
    method: 'POST', body: 'editor' in source ? { ...source.editor, picker } : picker, signal,
  })).data;
}
