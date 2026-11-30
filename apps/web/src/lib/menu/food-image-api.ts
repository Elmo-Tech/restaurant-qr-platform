import { apiFetch } from '../api/client';

export type ImageTargetKind = 'PRODUCT' | 'CATEGORY';

export interface FoodImageCandidate {
  imageId: string;
  expectedRevision: number;
  assetPath: string;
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
      expectedCurrentImageAssetPath,
    },
  });
  return response.data;
}
