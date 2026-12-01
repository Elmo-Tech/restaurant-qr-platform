import type { FoodImageCandidate, FoodImageSelection, FoodImageSuggestionRow } from '../menu/food-image-api';
import type { ImportDraft } from './types';

export interface DraftImageChoice {
  context: string;
  contextKey: string;
  candidates: FoodImageCandidate[];
  selectedId: string | null;
  needsReview: boolean;
}

export type DraftImageReview = Record<string, DraftImageChoice>;

export interface DraftImageContext {
  key: string;
  name: string;
}

/** Client comparison only; the API independently recomputes its own SHA-256
 * context key from the stored draft at approval. */
export function importImageContexts(draft: ImportDraft): Record<string, DraftImageContext> {
  const active = new Set(draft.activeLocales);
  const texts = (map: Record<string, string>) => Object.entries(map)
    .filter(([locale]) => active.has(locale))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([locale, text]) => [locale, text.trim()]);
  const rows: Record<string, DraftImageContext> = {};
  for (const category of draft.categories) {
    if (!category.included || !category.products.some((product) => product.included)) continue;
    const categoryNames = texts(category.names);
    if (!category.useExisting) rows[category.id] = {
      key: JSON.stringify(['CATEGORY', categoryNames]),
      name: category.names[draft.defaultLocale] ?? '',
    };
    for (const product of category.products) {
      if (!product.included) continue;
      rows[product.id] = {
        key: JSON.stringify(['PRODUCT', categoryNames, category.useExisting, category.matchedCategoryId, texts(product.names), texts(product.descriptions)]),
        name: product.names[draft.defaultLocale] ?? '',
      };
    }
  }
  return rows;
}

export function mergeImageReview(
  previous: DraftImageReview,
  rows: FoodImageSuggestionRow[],
  contexts: Record<string, DraftImageContext>,
): DraftImageReview {
  const next: DraftImageReview = { ...previous };
  for (const row of rows) {
    const context = contexts[row.rowId];
    if (!context) continue;
    const old = previous[row.rowId];
    const oldCandidate = old?.candidates.find((candidate) => candidate.imageId === old.selectedId);
    const stillValid = old?.context === context.key && old.contextKey === row.contextKey &&
      oldCandidate && row.candidates.some((candidate) => candidate.imageId === oldCandidate.imageId && candidate.expectedRevision === oldCandidate.expectedRevision);
    // A reviewed choice is never silently swapped for another candidate.
    // Default-select only a row the operator has not previously reviewed.
    next[row.rowId] = {
      context: context.key,
      contextKey: row.contextKey,
      candidates: row.candidates,
      selectedId: !old ? row.candidates[0]?.imageId ?? null : stillValid ? old.selectedId : null,
      needsReview: Boolean(old && (old.needsReview || (old.selectedId && !stillValid))),
    };
  }
  return next;
}

export function isStaleChoice(choice: DraftImageChoice, context: DraftImageContext): boolean {
  return choice.needsReview || Boolean(choice.selectedId && choice.context !== context.key);
}

export function reviewSelections(
  review: DraftImageReview,
  contexts: Record<string, DraftImageContext>,
): { selections: FoodImageSelection[]; staleCount: number; candidateCount: number } {
  const selections: FoodImageSelection[] = [];
  let staleCount = 0;
  let candidateCount = 0;
  for (const [rowId, context] of Object.entries(contexts)) {
    const row = review[rowId];
    if (!row) continue;
    const stale = isStaleChoice(row, context);
    if (stale) { staleCount++; continue; }
    if (row.context !== context.key) continue;
    if (row.candidates.length) candidateCount++;
    const candidate = row.candidates.find((image) => image.imageId === row.selectedId);
    if (candidate) selections.push({
      rowId,
      imageId: candidate.imageId,
      expectedRevision: candidate.expectedRevision,
      contextKey: row.contextKey,
    });
  }
  return { selections, staleCount, candidateCount };
}

export function setAllImageChoices(review: DraftImageReview, contexts: Record<string, DraftImageContext>, select: boolean): DraftImageReview {
  const next = { ...review };
  for (const [id, context] of Object.entries(contexts)) {
    const row = review[id];
    if (!row) continue;
    if (!select) next[id] = { ...row, selectedId: null, needsReview: false };
    else if (!isStaleChoice(row, context) && row.context === context.key)
      next[id] = { ...row, selectedId: row.selectedId ?? row.candidates[0]?.imageId ?? null };
  }
  return next;
}
