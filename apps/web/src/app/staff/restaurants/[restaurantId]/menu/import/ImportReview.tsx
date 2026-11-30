'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import type { MessageKey } from '../../../../../../lib/i18n/messages';
import * as importApi from '../../../../../../lib/menu-import/api';
import { importImageContexts, isStaleChoice, mergeImageReview, reviewSelections, setAllImageChoices, type DraftImageReview, type DraftImageChoice, type DraftImageContext } from '../../../../../../lib/menu-import/image-review';
import { ApiError } from '../../../../../../lib/api/errors';
import { resolveAssetUrl } from '../../../../../../lib/media/asset-url';
import { Dialog } from '../../../../../../components/ui/Dialog';
import type {
  ApproveResult,
  DraftCategory,
  DraftFlag,
  DraftProduct,
  ImportDraft,
} from '../../../../../../lib/menu-import/types';
import { formatMoney } from '../../../../../../lib/public-menu/price-format';
import { localeDirection, localeLabel } from '../../../../../../lib/settings/locale-labels';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../../lib/menu/error-message';
import { Alert } from '../../../../../../components/ui/Alert';
import { Badge } from '../../../../../../components/ui/Badge';
import { Button } from '../../../../../../components/ui/Button';
import { Card } from '../../../../../../components/ui/Card';
import { ConfirmDialog } from '../../../../../../components/ui/ConfirmDialog';
import { Input } from '../../../../../../components/ui/Input';
import { LoadingState } from '../../../../../../components/ui/LoadingState';
import { Select } from '../../../../../../components/ui/Select';
import { Textarea } from '../../../../../../components/ui/Textarea';

interface ImportReviewProps {
  restaurantId: string;
  publicId: string;
  currencyCode: string;
  onApproved: (result: ApproveResult) => void;
  onDiscarded: () => void;
}

const FLAG_VARIANT: Record<DraftFlag, 'destructive' | 'warning' | 'info' | 'neutral'> = {
  MISSING_PRICE: 'destructive',
  MISSING_NAME: 'destructive',
  LOW_CONFIDENCE: 'warning',
  ALREADY_EXISTS: 'info',
  MISSING_TRANSLATION: 'neutral',
};

/** Review of the Draft: edit, include / exclude, then approve. Every edit is saved at once and the Draft reloaded, so the flags are always the Backend's. */
export function ImportReview({
  restaurantId,
  publicId,
  currencyCode,
  onApproved,
  onDiscarded,
}: ImportReviewProps) {
  const { t, tp, locale } = useStaffI18n();
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [productStatus, setProductStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [imageReview, setImageReview] = useState<DraftImageReview>({});
  const [matchingBusy, setMatchingBusy] = useState(false);
  const [savingEdits, setSavingEdits] = useState(0);
  const [alternative, setAlternative] = useState<{ rowId: string; imageId: string } | null>(null);
  const editQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const storageKey = `wayta:import-images:v1:${restaurantId}:${publicId}`;

  const fail = useCallback((caught: unknown) => {
    if (isUnauthenticatedError(caught)) {
      redirectToLogin();
      return;
    }
    setError(describeError(caught));
  }, []);

  const reload = useCallback(async () => {
    try {
      setDraft(await importApi.getDraft(restaurantId, publicId));
    } catch (caught) {
      fail(caught);
    }
  }, [restaurantId, publicId, fail]);

  useEffect(() => {
    let cancelled = false;
    importApi
      .getDraft(restaurantId, publicId)
      .then((loaded) => {
        if (!cancelled) {
          const saved = restoreReview(storageKey);
          setImageReview(saved?.images ?? {});
          setProductStatus(saved?.productStatus ?? 'ACTIVE');
          setDraft(loaded);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) fail(caught);
      });
    return () => {
      cancelled = true;
    };
  }, [restaurantId, publicId, fail, storageKey]);

  useEffect(() => {
    if (draft?.job.publicId !== publicId) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ images: imageReview, productStatus }));
    } catch { /* Optional browser persistence must not block import. */ }
  }, [draft, publicId, imageReview, productStatus, storageKey]);

  function clearReviewStorage() {
    try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be unavailable. */ }
  }

  /** Saves one edit, then reloads the Draft. */
  async function save(action: () => Promise<void>) {
    setSavingEdits((count) => count + 1);
    // Finish blur edits in order before taking the matching/approval snapshot.
    const task = editQueue.current.then(async () => {
      setError(null);
      try {
        await action();
        await reload();
        return true;
      } catch (caught) {
        fail(caught);
        await reload();
        return false;
      }
    });
    editQueue.current = task;
    try { await task; } finally { setSavingEdits((count) => count - 1); }
  }

  async function suggest() {
    if (matchingBusy || busy) return;
    setMatchingBusy(true);
    setError(null);
    try {
      if (!(await editQueue.current)) {
        setError(t('error.network'));
        editQueue.current = Promise.resolve(true);
        return;
      }
      const snapshot = await importApi.getDraft(restaurantId, publicId);
      const contexts = importImageContexts(snapshot);
      const rows = await importApi.suggestImportImages(restaurantId, publicId);
      const fresh = await importApi.getDraft(restaurantId, publicId);
      setDraft(fresh);
      const freshContexts = importImageContexts(fresh);
      const changed = rows.some((row) => contexts[row.rowId]?.key !== freshContexts[row.rowId]?.key);
      setImageReview((previous) => mergeImageReview(previous, rows, contexts));
      if (changed) setError(t('import.images.changed'));
    } catch (caught) {
      fail(caught);
    } finally {
      setMatchingBusy(false);
    }
  }

  async function approve(withImages: boolean) {
    if (busy || matchingBusy) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await editQueue.current)) {
        setError(t('error.network'));
        editQueue.current = Promise.resolve(true);
        return;
      }
      const selections = withImages
        ? reviewSelections(imageReview, importImageContexts(await importApi.getDraft(restaurantId, publicId)))
        : null;
      if (selections && (selections.staleCount || !selections.selections.length)) {
        setError(t('import.images.staleSummary'));
        await reload();
        return;
      }
      const result = await importApi.approveImport(restaurantId, publicId, productStatus, selections?.selections);
      clearReviewStorage();
      onApproved(result);
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'FOOD_IMAGE_SELECTION_CHANGED') {
        const ids = (caught.details as { rowIds?: unknown } | undefined)?.rowIds;
        if (Array.isArray(ids)) setImageReview((previous) => {
          const next = { ...previous };
          for (const id of ids) {
            if (typeof id === 'string' && next[id]) next[id] = { ...next[id], candidates: [], needsReview: true };
          }
          return next;
        });
      }
      fail(caught);
      await reload();
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    setBusy(true);
    try {
      await editQueue.current;
      await importApi.discardImport(restaurantId, publicId);
      clearReviewStorage();
      onDiscarded();
    } catch (caught) {
      setConfirmDiscard(false);
      fail(caught);
    } finally {
      setBusy(false);
    }
  }

  if (!draft) {
    return error ? <Alert variant="error">{error}</Alert> : <LoadingState label={t('import.loading')} />;
  }

  const locales = [draft.defaultLocale, ...draft.activeLocales.filter((l) => l !== draft.defaultLocale)];
  const toAdd = draft.categories
    .filter((c) => c.included)
    .reduce((sum, c) => sum + c.products.filter((p) => p.included).length, 0);
  const categoriesWithItems = draft.categories.filter(
    (c) => c.included && c.products.some((p) => p.included),
  ).length;

  const contexts = importImageContexts(draft);
  const selection = reviewSelections(imageReview, contexts);
  const hasReview = Object.keys(imageReview).length > 0;
  const actionsDisabled = busy || matchingBusy || savingEdits > 0 || draft.blockerCount > 0 || toAdd === 0;

  function chooseImage(rowId: string, imageId: string | null) {
    setImageReview((previous) => {
      const row = previous[rowId];
      if (!row) return previous;
      if (imageId !== null && (row.context !== contexts[rowId]?.key || !row.candidates.some((candidate) => candidate.imageId === imageId))) return previous;
      return { ...previous, [rowId]: { ...row, selectedId: imageId, needsReview: false } };
    });
  }

  function photoForRow(rowId: string) {
    const choice = imageReview[rowId];
    const context = contexts[rowId];
    if (!choice || !context) return null;
    return <ImportPhoto choice={choice} context={context}
      onSelect={(imageId) => chooseImage(rowId, imageId)}
      onAlternatives={(imageId) => setAlternative({ rowId, imageId })}
      disabled={busy || matchingBusy}
    />;
  }

  const alternateRow = alternative ? imageReview[alternative.rowId] : undefined;
  const alternateContext = alternative ? contexts[alternative.rowId] : undefined;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-xl font-semibold text-foreground">{t('import.review.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('import.review.summary', { products: toAdd, categories: categoriesWithItems })}
          {' · '}
          <span dir="auto">{t('import.review.file', { name: draft.job.sourceFileName })}</span>
        </p>
      </div>

      {error ? <Alert variant="error">{error}</Alert> : null}

      {draft.job.warnings.map((warning) => (
        <Alert key={warning} variant="warning">
          {t(
            (`import.review.warning.${warning}` in WARNING_KEYS
              ? `import.review.warning.${warning}`
              : 'import.review.warning.default') as MessageKey,
          )}
        </Alert>
      ))}

      {draft.blockerCount > 0 ? (
        <Alert variant="warning">{tp('import.review.blockers', draft.blockerCount)}</Alert>
      ) : toAdd === 0 ? (
        <Alert variant="info">{t('import.review.empty')}</Alert>
      ) : (
        <Alert variant="success">{t('import.review.ready')}</Alert>
      )}

      {selection.staleCount ? <Alert variant="warning">{t('import.images.staleSummary')}</Alert> : null}
      {hasReview && !selection.candidateCount && !selection.staleCount ? <Alert variant="info">{t('import.images.none')}</Alert> : null}
      <fieldset disabled={busy || matchingBusy} className="flex min-w-0 flex-col gap-5 border-0 p-0">
      {draft.categories.map((category) => (
        <CategoryCard
          key={category.id}
          category={category}
          locales={locales}
          defaultLocale={draft.defaultLocale}
          currencyCode={currencyCode}
          uiLocale={locale}
          photoForRow={photoForRow}
          onCategory={(input) =>
            save(() => importApi.updateDraftCategory(restaurantId, publicId, category.id, input))
          }
          onProduct={(productId, input) =>
            save(() => importApi.updateDraftProduct(restaurantId, publicId, productId, input))
          }
        />
      ))}
      </fieldset>

      <Card className="sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-10 lg:bottom-3">
        {hasReview ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <span className="text-sm font-medium text-foreground" aria-live="polite">{t('import.images.selected', { count: selection.selections.length })}</span>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="ghost" size="sm" disabled={busy || matchingBusy || selection.candidateCount === 0} onClick={() => setImageReview((previous) => setAllImageChoices(previous, contexts, true))}>{t('import.images.selectAll')}</Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy || matchingBusy} onClick={() => setImageReview((previous) => setAllImageChoices(previous, contexts, false))}>{t('import.images.deselectAll')}</Button>
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="import-status" className="text-sm font-medium text-secondary-foreground">
              {t('import.approve.status')}
            </label>
            <Select
              id="import-status"
              value={productStatus}
              onChange={(event) => setProductStatus(event.target.value as 'ACTIVE' | 'INACTIVE')}
              className="sm:w-64"
            >
              <option value="ACTIVE">{t('import.approve.published')}</option>
              <option value="INACTIVE">{t('import.approve.hidden')}</option>
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setConfirmDiscard(true)} disabled={busy || matchingBusy || savingEdits > 0}>
              {t('import.discard')}
            </Button>
            <Button variant="secondary" onClick={() => void approve(false)} disabled={actionsDisabled}>
              {busy ? t('import.approve.submitting') : t('import.images.without')}
            </Button>
            <Button variant={hasReview ? 'secondary' : 'primary'} onClick={() => void suggest()} disabled={actionsDisabled}>
              {matchingBusy ? t('import.images.suggesting') : t('import.images.suggest')}
            </Button>
            {hasReview ? <Button onClick={() => void approve(true)} disabled={actionsDisabled || selection.staleCount > 0 || selection.selections.length === 0}>
              {t('import.images.with', { count: selection.selections.length })}
            </Button> : null}
          </div>
        </div>
      </Card>

      <Dialog
        open={Boolean(alternative && alternateRow && alternateContext && alternateRow.context === alternateContext.key)}
        title={alternateContext?.name ?? t('import.images.alternatives')}
        mobileSheet
        isSubmitting={false}
        submitDisabled={!alternative || !alternateRow?.candidates.some((candidate) => candidate.imageId === alternative.imageId)}
        submitLabel={t('import.images.use')}
        onClose={() => setAlternative(null)}
        onSubmit={(event) => {
          event.preventDefault();
          if (alternative) chooseImage(alternative.rowId, alternative.imageId);
          setAlternative(null);
        }}
      >
        <div className="grid grid-cols-3 gap-3">
          {alternateRow?.candidates.map((candidate, index) => {
            const selected = alternative?.imageId === candidate.imageId;
            return <button
              type="button" key={candidate.imageId}
              aria-label={t('menu.image.choice', { count: index + 1 })}
              aria-pressed={selected}
              onClick={() => setAlternative((previous) => previous ? { ...previous, imageId: candidate.imageId } : null)}
              className={`relative aspect-square overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? 'border-primary' : 'border-border'}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
              <img src={resolveAssetUrl(candidate.assetPath) ?? ''} alt="" className="h-full w-full object-cover" />
              {selected ? <span aria-hidden="true" className="absolute end-1 top-1 rounded bg-primary px-1 text-xs text-primary-foreground">✓</span> : null}
            </button>;
          })}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirmDiscard}
        title={t('import.discard.title')}
        description={t('import.discard.body')}
        confirmLabel={t('import.discard.confirm')}
        isSubmitting={busy}
        onConfirm={() => void discard()}
        onClose={() => setConfirmDiscard(false)}
      />
    </div>
  );
}

const WARNING_KEYS: Record<string, true> = {
  'import.review.warning.RESULT_TRUNCATED': true,
  'import.review.warning.MODEL_OUTPUT_MAY_BE_INCOMPLETE': true,
  'import.review.warning.SOME_FILES_FAILED': true,
};

interface CategoryCardProps {
  category: DraftCategory;
  locales: string[];
  defaultLocale: string;
  currencyCode: string;
  uiLocale: string;
  photoForRow: (rowId: string) => ReactNode;
  onCategory: (input: {
    included?: boolean;
    useExisting?: boolean;
    names?: Record<string, string | null>;
  }) => Promise<void>;
  onProduct: (
    productId: string,
    input: {
      included?: boolean;
      price?: string | null;
      names?: Record<string, string | null>;
      descriptions?: Record<string, string | null>;
    },
  ) => Promise<void>;
}

function CategoryCard({
  category,
  locales,
  defaultLocale,
  currencyCode,
  uiLocale,
  photoForRow,
  onCategory,
  onProduct,
}: CategoryCardProps) {
  const { t } = useStaffI18n();
  const title = category.names[defaultLocale] ?? Object.values(category.names)[0] ?? '';
  const missingName = category.flags.includes('MISSING_NAME');

  return (
    <Card className="flex flex-col gap-4 p-0">
      <div className="flex flex-col gap-3 border-b border-border p-4">
        <label className="flex items-center gap-2 text-sm font-medium text-foreground">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={category.included}
            onChange={(event) => void onCategory({ included: event.target.checked })}
          />
          {t('import.category.include')}
        </label>

        <div className="flex items-start gap-3">
          {photoForRow(category.id)}
          <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          {locales.map((code) => (
            <div key={code} className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground" htmlFor={`c-${category.id}-${code}`}>
                {t('import.category.name', { language: localeLabel(code) })}
              </label>
              <Input
                id={`c-${category.id}-${code}`}
                key={`${code}-${category.names[code] ?? ''}`}
                dir={localeDirection(code)}
                defaultValue={category.names[code] ?? ''}
                aria-invalid={code === defaultLocale && missingName}
                onBlur={(event) => {
                  const value = event.target.value.trim();
                  if (value !== (category.names[code] ?? '')) void onCategory({ names: { [code]: value } });
                }}
              />
            </div>
          ))}
          </div>
        </div>

        {category.matchedCategoryId ? (
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-muted-foreground">{t('import.category.existsHint')}</span>
            <Select
              aria-label={t('import.category.existsHint')}
              value={category.useExisting ? 'existing' : 'new'}
              onChange={(event) => void onCategory({ useExisting: event.target.value === 'existing' })}
              className="sm:w-80"
            >
              <option value="existing">{t('import.category.useExisting', { name: title })}</option>
              <option value="new">{t('import.category.createNew')}</option>
            </Select>
          </div>
        ) : null}
      </div>

      <ul className={category.included ? 'divide-y divide-border' : 'divide-y divide-border opacity-50'}>
        {category.products.map((product) => (
          <ProductRow
            key={product.id}
            product={product}
            locales={locales}
            defaultLocale={defaultLocale}
            currencyCode={currencyCode}
            uiLocale={uiLocale}
            photo={photoForRow(product.id)}
            onChange={(input) => onProduct(product.id, input)}
          />
        ))}
      </ul>
    </Card>
  );
}

function ProductRow({
  product,
  locales,
  defaultLocale,
  currencyCode,
  uiLocale,
  photo,
  onChange,
}: {
  product: DraftProduct;
  locales: string[];
  defaultLocale: string;
  currencyCode: string;
  uiLocale: string;
  photo: ReactNode;
  onChange: (input: {
    included?: boolean;
    price?: string | null;
    names?: Record<string, string | null>;
    descriptions?: Record<string, string | null>;
  }) => Promise<void>;
}) {
  const { t } = useStaffI18n();
  const hasSizes = product.sizes.length >= 2;
  // A description belongs to a language the product has a name in (the Backend keeps one translation per language).
  const descriptionLocales = locales.filter((code) => Boolean(product.names[code]));
  const hasDescription = descriptionLocales.some((code) => Boolean(product.descriptions[code]));
  const [addingDescription, setAddingDescription] = useState(false);

  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-medium text-foreground">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={product.included}
            onChange={(event) => void onChange({ included: event.target.checked })}
          />
          {product.included ? t('import.product.include') : t('import.product.hidden')}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {product.flags.map((flag) => (
            <Badge key={flag} variant={FLAG_VARIANT[flag]}>
              {t(`import.product.flag.${flag}` as MessageKey)}
            </Badge>
          ))}
        </div>
      </div>

      <div className="flex items-start gap-3">
        {photo}
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_140px]">
        {locales.map((code) => (
          <div key={code} className="flex flex-col gap-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor={`p-${product.id}-${code}`}>
              {t('import.product.name', { language: localeLabel(code) })}
            </label>
            <Input
              id={`p-${product.id}-${code}`}
              key={`${code}-${product.names[code] ?? ''}`}
              dir={localeDirection(code)}
              defaultValue={product.names[code] ?? ''}
              aria-invalid={code === defaultLocale && !product.names[code]}
              onBlur={(event) => {
                const value = event.target.value.trim();
                if (value !== (product.names[code] ?? '')) void onChange({ names: { [code]: value } });
              }}
            />
          </div>
        ))}

        {hasSizes ? null : (
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-muted-foreground" htmlFor={`pr-${product.id}`}>
              {t('import.product.price')} ({currencyCode})
            </label>
            <Input
              id={`pr-${product.id}`}
              key={`price-${product.price ?? ''}`}
              inputMode="decimal"
              dir="ltr"
              placeholder={t('import.product.pricePlaceholder')}
              defaultValue={product.price ?? ''}
              aria-invalid={product.flags.includes('MISSING_PRICE')}
              onBlur={(event) => {
                const value = event.target.value.trim();
                if (value !== (product.price ?? '')) void onChange({ price: value === '' ? null : value });
              }}
            />
          </div>
        )}
        </div>
      </div>

      {hasDescription || addingDescription ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {descriptionLocales.map((code) => (
            <div key={code} className="flex flex-col gap-1">
              <label className="text-xs font-medium text-muted-foreground" htmlFor={`pd-${product.id}-${code}`}>
                {t('import.product.description', { language: localeLabel(code) })}
              </label>
              <Textarea
                id={`pd-${product.id}-${code}`}
                key={`${code}-${product.descriptions[code] ?? ''}`}
                rows={2}
                maxLength={500}
                dir={localeDirection(code)}
                defaultValue={product.descriptions[code] ?? ''}
                onBlur={(event) => {
                  const value = event.target.value.trim();
                  if (value !== (product.descriptions[code] ?? '')) {
                    void onChange({ descriptions: { [code]: value === '' ? null : value } });
                  }
                }}
              />
            </div>
          ))}
        </div>
      ) : descriptionLocales.length > 0 ? (
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setAddingDescription(true)}>
            {t('import.product.addDescription')}
          </Button>
        </div>
      ) : null}

      {hasSizes ? (
        <div className="text-sm">
          <span className="font-medium text-secondary-foreground">{t('import.product.sizes')}: </span>
          <span className="text-muted-foreground" dir="auto">
            {product.sizes
              .map(
                (size) =>
                  `${size.names[defaultLocale] ?? Object.values(size.names)[0] ?? ''} ${formatMoney(size.price, currencyCode, uiLocale)}`,
              )
              .join(' · ')}
          </span>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('import.product.sizesNote')}</p>
        </div>
      ) : null}
    </li>
  );
}


function ImportPhoto({ choice, context, onSelect, onAlternatives, disabled }: {
  choice: DraftImageChoice;
  context: DraftImageContext;
  onSelect: (imageId: string | null) => void;
  onAlternatives: (imageId: string) => void;
  disabled: boolean;
}) {
  const { t } = useStaffI18n();
  const stale = isStaleChoice(choice, context);
  const sameContext = choice.context === context.key;
  const candidate = sameContext
    ? choice.candidates.find((image) => image.imageId === choice.selectedId) ?? choice.candidates[0]
    : undefined;
  if (!candidate && !stale && !sameContext) return null;
  const checked = Boolean(candidate && !stale && choice.selectedId === candidate.imageId);
  return (
    <div className="flex w-20 shrink-0 flex-col gap-1.5">
      {candidate ? (
        <>
          <label className={`relative block h-20 w-20 cursor-pointer overflow-hidden rounded-lg border-2 ${checked ? 'border-primary' : 'border-border'}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
            <img src={resolveAssetUrl(candidate.assetPath) ?? ''} alt="" className={`h-full w-full object-cover ${checked ? '' : 'opacity-60'}`} />
            <input
              type="checkbox"
              aria-label={t('import.images.include', { name: context.name })}
              className="absolute end-1 top-1 h-4 w-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
              checked={checked}
              disabled={disabled}
              onChange={(event) => onSelect(event.target.checked ? candidate.imageId : null)}
            />
          </label>
          {choice.candidates.length > 1 ? (
            <button type="button" disabled={disabled} onClick={() => onAlternatives(candidate.imageId)} className="rounded text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {t('import.images.alternatives')}
            </button>
          ) : null}
        </>
      ) : !stale ? <span className="text-xs text-muted-foreground">{t('import.images.noMatch')}</span> : null}
      {stale ? (
        <div className="text-xs text-muted-foreground">
          <p>{t('import.images.stale')}</p>
          <button type="button" disabled={disabled} onClick={() => onSelect(null)} className="rounded font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">{t('import.images.skip')}</button>
        </div>
      ) : null}
    </div>
  );
}

function restoreReview(key: string): { images: DraftImageReview; productStatus: 'ACTIVE' | 'INACTIVE' } | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { images?: DraftImageReview; productStatus?: string };
    if (!saved.images || typeof saved.images !== 'object' || Array.isArray(saved.images)) return null;
    const uuid = /^[0-9a-f-]{36}$/i;
    const valid = Object.entries(saved.images).every(([id, row]) =>
      uuid.test(id) && row && typeof row.context === 'string' &&
      /^[a-f0-9]{64}$/.test(row.contextKey) && typeof row.needsReview === 'boolean' &&
      (row.selectedId === null || typeof row.selectedId === 'string') &&
      Array.isArray(row.candidates) && row.candidates.length <= 3 &&
      row.candidates.every((candidate) => candidate && uuid.test(candidate.imageId) &&
        Number.isInteger(candidate.expectedRevision) && candidate.expectedRevision >= 0 &&
        /^\/media\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(candidate.assetPath)),
    );
    if (!valid || Object.keys(saved.images).length > 880) return null;
    return { images: saved.images, productStatus: saved.productStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE' };
  } catch { return null; }
}
