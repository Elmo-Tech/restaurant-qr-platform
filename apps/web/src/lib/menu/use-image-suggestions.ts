'use client';

import { useEffect, useRef, useState } from 'react';
import { describeError, isUnauthenticatedError, redirectToLogin } from './error-message';
import { suggestFoodImages, type ChosenFoodImage, type FoodImageCandidate, type FoodImageQuery, type FoodImageSuggestionRow } from './food-image-api';

/** No requests on typing or mount. Responses and pending choices belong to
 * the exact form snapshot that requested them. Changing the context never
 * changes a persisted image. */
export function useImageSuggestions({
  restaurantId, scopeKey, query, enabled, onChoose,
}: {
  restaurantId: string;
  scopeKey: string;
  query: FoodImageQuery;
  enabled: boolean;
  onChoose: () => void;
}) {
  const key = JSON.stringify([restaurantId, scopeKey, query]);
  const [result, setResult] = useState<{ key: string; row: FoodImageSuggestionRow | null; error: string | null } | null>(null);
  const [selected, setSelected] = useState<{ key: string; image: ChosenFoodImage } | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), [key]);

  const current = result?.key === key ? result : null;
  const pending = selected?.key === key ? selected.image : null;
  const stale = selected !== null && selected.key !== key;
  const busy = loadingKey === key;
  const canSuggest = enabled && query.names.some((name) => name.trim().length >= 2);

  function reset() {
    controllerRef.current?.abort();
    setResult(null);
    setSelected(null);
    setLoadingKey(null);
  }

  function clearChoice() {
    setSelected(null);
  }

  async function suggest() {
    if (!canSuggest || busy) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoadingKey(key);
    setResult(null);
    try {
      const row = await suggestFoodImages(restaurantId, query, controller.signal);
      if (controller.signal.aborted) return;
      setResult({ key, row, error: null });
      setSelected((previous) => previous?.key === key &&
        (previous.image.manual && previous.image.contextKey === row.contextKey || row.candidates.some((candidate) =>
          candidate.imageId === previous.image.imageId &&
          candidate.expectedRevision === previous.image.expectedRevision)) ? previous : null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isUnauthenticatedError(error)) { redirectToLogin(); return; }
      setResult({ key, row: null, error: describeError(error) });
    } finally {
      if (controllerRef.current === controller) setLoadingKey(null);
    }
  }

  function choose(candidate: FoodImageCandidate) {
    if (!current?.row?.candidates.some((image) => image.imageId === candidate.imageId &&
      image.expectedRevision === candidate.expectedRevision)) return;
    onChoose();
    setSelected({ key, image: { ...candidate, contextKey: current.row.contextKey } });
  }

  function chooseManual(choice: ChosenFoodImage) {
    if (!canSuggest) return;
    onChoose();
    setSelected({ key, image: { ...choice, manual: true } });
  }

  return {
    current, pending, stale, busy, canSuggest, suggest, choose, reset, clearChoice,
    chooseManual, pickerSource: { restaurantId, editor: query }, pickerKey: key,
  };
}

export type ImageSuggestionsState = ReturnType<typeof useImageSuggestions>;
