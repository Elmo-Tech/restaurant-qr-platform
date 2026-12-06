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
    const manual = old?.context === context.key && old.contextKey === row.contextKey && !old.needsReview
      ? old.candidates.find(candidate => candidate.manual) : undefined;
    const stillValid = old?.context === context.key && old.contextKey === row.contextKey &&
      oldCandidate && (manual?.imageId === oldCandidate.imageId || row.candidates.some((candidate) => candidate.imageId === oldCandidate.imageId && candidate.expectedRevision === oldCandidate.expectedRevision));
    // A reviewed choice is never silently swapped for another candidate.
    // Default-select only a row the operator has not previously reviewed.
    next[row.rowId] = {
      context: context.key,
      contextKey: row.contextKey,
      candidates: manual ? [manual, ...row.candidates.filter(candidate => candidate.imageId !== manual.imageId)].slice(0, 3) : row.candidates,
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
      ...(candidate.manual ? { manual: true } : {}),
      ...(candidate.upload ? { upload: true } : {}),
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

/** A manual choice is deliberate, including when the strict matcher returned
 * no candidates. Keep it in the thumbnail slot without silently selecting
 * another candidate on the next batch request. */
export function chooseManualImage(review: DraftImageReview, rowId: string, context: DraftImageContext, choice: FoodImageCandidate & {contextKey: string}): DraftImageReview {
  const old = review[rowId];
  const candidate: FoodImageCandidate = {
    imageId: choice.imageId, expectedRevision: choice.expectedRevision,
    assetPath: choice.assetPath, manual: true,
    ...(choice.upload ? { upload: true } : {}),
  };
  return { ...review, [rowId]: {
    context: context.key, contextKey: choice.contextKey,
    candidates: [candidate, ...(old?.context === context.key && old.contextKey === choice.contextKey
      ? old.candidates.filter(image => !image.manual && image.imageId !== candidate.imageId) : [])].slice(0, 3),
    selectedId: candidate.imageId, needsReview: false,
  } };
}

/** Restore server-owned uploads when a tab has no saved review. If a
 * previously selected upload was replaced/expired, require explicit review
 * rather than silently adopting a different file. */
export function restoreStagedUploads(previous: DraftImageReview, draft: ImportDraft): DraftImageReview {
  const next = { ...previous };
  const contexts = importImageContexts(draft);
  const uploads = new Map((draft.stagedUploads ?? []).map(upload => [upload.rowId, upload]));
  for (const [rowId, context] of Object.entries(contexts)) {
    const old = next[rowId];
    const staged = uploads.get(rowId);
    const oldUpload = old?.candidates.find(candidate => candidate.upload);
    if (oldUpload && oldUpload.imageId !== staged?.imageId) {
      next[rowId] = { ...old, candidates: old.candidates.filter(candidate => !candidate.upload),
        selectedId: old.selectedId === oldUpload.imageId ? null : old.selectedId,
        needsReview: Boolean(old.needsReview || old.selectedId === oldUpload.imageId) };
    } else if (!old && staged) {
      const added = chooseManualImage(next, rowId, context, staged);
      next[rowId] = { ...added[rowId], needsReview: Boolean(staged.needsReview) };
    }
  }
  return next;
}

/** Forget only the exact uploaded image removed by this operator. */
export function forgetStagedUpload(review: DraftImageReview, rowId: string, uploadId: string): DraftImageReview {
  const row = review[rowId];
  if (!row?.candidates.some(candidate => candidate.upload && candidate.imageId === uploadId)) return review;
  return { ...review, [rowId]: { ...row,
    candidates: row.candidates.filter(candidate => !candidate.upload || candidate.imageId !== uploadId),
    selectedId: row.selectedId === uploadId ? null : row.selectedId,
    needsReview: row.selectedId === uploadId ? false : row.needsReview,
  } };
}
