'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import * as menuApi from '../../../../../../lib/menu/api';
import * as settingsApi from '../../../../../../lib/settings/api';
import type {
  Category,
  Menu,
  ModifierGroup,
  Product,
  ProductAvailability,
  ProductVariant,
} from '../../../../../../lib/menu/types';
import type { RestaurantLocalesResponse } from '../../../../../../lib/settings/types';
import { localeDirection, localeLabel } from '../../../../../../lib/settings/locale-labels';
import { useTranslationsEditor } from '../../../../../../lib/menu/use-translations-editor';
import { ApiError } from '../../../../../../lib/api/errors';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../../lib/menu/error-message';
import { Alert } from '../../../../../../components/ui/Alert';
import { Button } from '../../../../../../components/ui/Button';
import { Card } from '../../../../../../components/ui/Card';
import { FormField } from '../../../../../../components/ui/FormField';
import { FormSection } from '../../../../../../components/ui/FormSection';
import { Input } from '../../../../../../components/ui/Input';
import { Select } from '../../../../../../components/ui/Select';
import { Textarea } from '../../../../../../components/ui/Textarea';
import { LoadingState } from '../../../../../../components/ui/LoadingState';
import { LanguageTabs, type LanguageTabOption } from '../../../../../../components/menu/LanguageTabs';
import { TranslationFields } from '../../../../../../components/menu/TranslationFields';
import { ImageField } from '../../../../../../components/menu/ImageField';
import { useImageSuggestions } from '../../../../../../lib/menu/use-image-suggestions';
import { assignFoodImage } from '../../../../../../lib/menu/food-image-api';
import {
  isUnresolvedFor,
  preflightUnresolvedAssignment,
  reconcileImageAssignment,
  unresolvedAfter,
  type UnresolvedAssignment,
} from '../../../../../../lib/menu/image-assign-recovery';
import { resolveAssetUrl } from '../../../../../../lib/media/asset-url';
import { validateImageFile } from '../../../../../../lib/menu/image-validation';
import { ModifiersSection } from './ModifiersSection';
import { SuggestionsSection } from './SuggestionsSection';
import { DraftSizes, VariantsSection, type SizeDraft } from './VariantsSection';
import { ProductPreview } from './ProductPreview';
import { ProductNavigator } from './ProductNavigator';
import { MobileProductSave } from './MobileProductSave';
import { toMinorUnits } from '../../../../../../lib/public-menu/money';
import { useAddonsPreview } from './use-addons-preview';
import { Switch } from '../../../../../../components/ui/Switch';
import type {
  PublicMenuVariant,
  PublicProductDiscount,
} from '../../../../../../lib/public-menu/types';
import {
  previewDiscount,
  validateDiscountForm,
} from '../../../../../../lib/menu/discount';
import {
  EMPTY_FORM,
  discountNeedsValidation,
  hasProductChanges,
  planProductWrite,
  reconcileAfterSave,
  sizePriceConfirmedDuring,
  shouldWriteAvailability,
  toDiscountInput,
  toFormState,
  type ProductFormState,
} from '../../../../../../lib/menu/product-form-diff';
import { useUnsavedChangesGuard } from '../../../../../../lib/menu/use-unsaved-changes-guard';
import { scopeCatalogue } from '../../../../../../lib/menu/product-navigator';
import { focusInvalidFormField } from '../../../../../../lib/staff/focus-invalid-field';
import {
  menuPageHref,
  parseMenuContext,
  resolveMenuContext,
  withMenuContext,
  type MenuContext,
} from '../../../../../../lib/menu/menu-context-url';

/** Mirrors the Backend's accepted decimal-string shape (money-decimal.ts) -- helpful client validation only, never authoritative (CLAUDE.md #27). */
const MONEY_DECIMAL_PATTERN = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;

export interface ProductEditorProps {
  restaurantId: string;
  currencyCode: string;
  /** `menu.manage` AND `allBranches === true` -- the Server page already refuses to render this component at all when false; kept here only to disable controls defensively. */
  canManage: boolean;
  mode: 'create' | 'edit';
  productId?: string;
}

/** A product added to (or moved into) a Category goes to the end of it. Drag-and-drop ordering in the Menu workspace is the way to place it elsewhere. */
function nextDisplayOrder(products: readonly Product[], categoryId: string): number {
  let max = -1;
  for (const product of products) {
    if (product.categoryId === categoryId && product.displayOrder > max) max = product.displayOrder;
  }
  return max + 1;
}

/** One in-progress, not-yet-saved secondary-locale translation typed while creating (FT-1 correction 2, Section 4). */
interface SecondaryDraft {
  name: string;
  description: string;
}
type SecondaryDrafts = Record<string, SecondaryDraft>;

/**
 * Dedicated Product Editor (FT-1, Section 9/10) -- replaces the former
 * inline Create/Edit form that used to live beneath the Product list.
 * Sections: Basic information, Pricing, Availability, Menu placement,
 * Customer options, Languages. Deliberately does NOT render Variants,
 * Modifiers, Dietary/Allergens/Nutrition, or any image upload UI (Section
 * 9/11) -- those are out of scope for this batch entirely, not disabled
 * placeholders.
 *
 * `status`/`basePrice`/`displayOrder`/`allowCustomerNotes`/`featured`/
 * `categoryId`/default-locale `name`/`description` all save through the
 * existing generic `createProduct`/`updateProduct` contract, exactly as
 * before. `availability` is the one field with its own dedicated Backend
 * endpoint (Section 13): on Edit, a changed `availability` is saved via
 * `updateProductAvailability` as a second call after the generic Update
 * succeeds, and a failure there is surfaced without pretending the whole
 * Save failed (Section 18/19) -- the generic fields the first call
 * persisted stay persisted and reflected in the form.
 *
 * Phase 6A-1 (safe save): `baseline` is the authoritative server snapshot the
 * form was loaded from (and is reconciled to after every write). Save sends
 * only the fields the user changed against it (`planProductWrite`), writes
 * availability only through its own endpoint and only when the user changed
 * it (so a sold-out toggle made elsewhere is never reverted by saving an
 * unrelated field), skips writes that would be no-ops, and keeps every
 * unsaved or failed edit in the form. `useUnsavedChangesGuard` protects the
 * unsaved state against unload and in-app links. This narrows the overwrite
 * window; it is NOT optimistic concurrency (Phase 6B).
 */
export function ProductEditor({
  restaurantId,
  currencyCode,
  canManage,
  mode,
  productId,
}: ProductEditorProps) {
  const { t } = useStaffI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialCategoryIdParam = searchParams.get('categoryId');
  const translationErrorParam = searchParams.get('translationError');
  const imageErrorParam = searchParams.get('imageError');
  const sizeErrorParam = searchParams.get('sizeError');
  const createdParam = searchParams.get('created');
  // Phase 6A-4: where the user came from (Menu / Category or All products / search / filters), carried in this URL by
  // the list. Syntactically valid here; checked against the loaded catalogue below before it is used.
  const urlContext = useMemo(() => parseMenuContext(searchParams, { legacy: false }), [searchParams]);

  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [menus, setMenus] = useState<Menu[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [locales, setLocales] = useState<RestaurantLocalesResponse | null>(null);
  const [product, setProduct] = useState<Product | null>(null);

  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  // The authoritative server snapshot of the form fields (create mode: the initial empty form). Never edited by the user.
  const [baseline, setBaseline] = useState<ProductFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [focusTarget, setFocusTarget] = useState<{ id: string; field: boolean } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Synchronous submit lock: `isSubmitting` is state and lags one render behind a fast double click / Enter + click.
  const submitLockRef = useRef(false);
  // Phase 6A-8: an image assignment whose outcome could not be read; the next Save reads before it sends anything.
  const unresolvedAssignRef = useRef<UnresolvedAssignment | null>(null);
  // Late-response protection: a save only applies its result while this page instance is mounted and no newer load
  // has replaced the snapshot it started from.
  const mountedRef = useRef(true);
  const saveGenerationRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Size writes save immediately from the Sizes section and the Backend re-derives the Product price from them, so the
  // header Save is coordinated with them (Phase 6A-1 review): `sizeWritesRef` counts size writes still running, and a Save
  // clicked meanwhile waits (`savePending`) and then runs against the settled state; `sizePriceRef` is the latest price the
  // sizes confirmed (null without active sizes), the one authority over an older product response.
  const formRef = useRef<HTMLFormElement>(null);
  // The sticky header's real height (it grows when the title or the section pills wrap) is published as
  // `--product-header-h` on the form, so the sticky Guest preview can sit below it instead of under it (a fixed offset
  // was 30 px short of the 150 px header). Layout only: nothing is read from or written to the Product.
  const headerObserverRef = useRef<ResizeObserver | null>(null);
  const observeHeader = useCallback((header: HTMLDivElement | null) => {
    headerObserverRef.current?.disconnect();
    headerObserverRef.current = null;
    const form = header?.parentElement;
    if (!header || !form || typeof ResizeObserver === 'undefined') return;
    const publish = () => form.style.setProperty('--product-header-h', `${Math.ceil(header.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    headerObserverRef.current = observer;
  }, []);
  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.field) {
      focusInvalidFormField(formRef.current, focusTarget.id);
    } else {
      const target = formRef.current?.querySelector<HTMLElement>(`#${focusTarget.id}`);
      target?.focus({ preventScroll: true });
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      target?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
    }
  }, [focusTarget]);
  const sizeWritesRef = useRef(0);
  const sizePriceRef = useRef<string | null>(null);
  const [sizeWriteBusy, setSizeWriteBusy] = useState(false);
  const [savePhase, setSavePhase] = useState<'idle' | 'waiting' | 'ready'>('idle');
  const savePending = savePhase !== 'idle';
  const handleSizeWrite = useCallback((running: boolean) => {
    sizeWritesRef.current = Math.max(0, sizeWritesRef.current + (running ? 1 : -1));
    setSizeWriteBusy(sizeWritesRef.current > 0);
  }, []);
  // Suggestions save with their own button; the section reports whether it holds unsaved changes.
  const [suggestionsDirty, setSuggestionsDirty] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [secondaryDrafts, setSecondaryDrafts] = useState<SecondaryDrafts>({});
  // The content language tab being edited: shared with the preview so it shows (in the right
  // language and direction) exactly what is being typed.
  const [activeLocale, setActiveLocale] = useState<string>('__default__');
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  // The product's add-ons (reported by the Add-ons section) and which preview view is open.
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[] | null>(null);
  const [previewView, setPreviewView] = useState<'card' | 'page'>('card');
  // The product's sizes (reported by the Sizes section) for the guest preview.
  const [variants, setVariants] = useState<ProductVariant[] | null>(null);
  const [sizeReadState, setSizeReadState] = useState<'loading' | 'loaded' | 'error'>('loading');
  // Each size's name in the secondary content language being edited (for the preview).
  const [variantNames, setVariantNames] = useState<{
    locale: string | null;
    names: Record<string, string>;
  }>({ locale: null, names: {} });
  const handleVariantNames = useCallback(
    (locale: string | null, names: Record<string, string>) => setVariantNames({ locale, names }),
    [],
  );
  // Create mode: sizes typed before the Product exists (saved right after it is created).
  const [sizeDrafts, setSizeDrafts] = useState<SizeDraft[]>([]);
  const handleDraftsChange = useCallback((drafts: SizeDraft[]) => {
    setSizeDrafts(drafts);
    if (drafts.length === 0) return;
    const cheapest = drafts.reduce((best, draft) =>
      toMinorUnits(draft.price) < toMinorUnits(best.price) ? draft : best,
    );
    setForm((prev) => (prev.basePrice === cheapest.price ? prev : { ...prev, basePrice: cheapest.price }));
  }, []);
  // While the Product has active sizes its price IS the cheapest size: keep the form's price in step.
  const handleVariantsChange = useCallback((list: ProductVariant[]) => {
    setVariants(list);
    const active = list.filter((variant) => variant.status === 'ACTIVE');
    if (active.length === 0) {
      sizePriceRef.current = null;
      return;
    }
    const cheapest = active.reduce((best, variant) =>
      toMinorUnits(variant.price) < toMinorUnits(best.price) ? variant : best,
    );
    sizePriceRef.current = cheapest.price;
    setForm((prev) => (prev.basePrice === cheapest.price ? prev : { ...prev, basePrice: cheapest.price }));
    // The price field is derived (read-only) while sizes exist and the Backend stored it when the size was written, so
    // it is not an unsaved edit: the snapshot follows it, and Save never re-sends it.
    setBaseline((prev) => (prev.basePrice === cheapest.price ? prev : { ...prev, basePrice: cheapest.price }));
  }, []);

  const [pendingImageFile, setPendingImageFile] = useState<File | null>(null);
  const [imageUploadBusy, setImageUploadBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const secondaryLocales = useMemo(
    () =>
      locales?.locales.filter((row) => !row.isDefault && row.isActive).map((row) => row.locale) ?? [],
    [locales],
  );
  // Saved translations (edit mode). Lifted here so the preview can show the language being
  // edited; the editor section below only renders them.
  const translations = useTranslationsEditor({
    restaurantId,
    entityId: mode === 'edit' ? (productId ?? null) : null,
    locales: secondaryLocales,
    list: menuApi.getProductTranslations,
    put: menuApi.putProductTranslation,
    remove: menuApi.deleteProductTranslation,
  });

  const matchingTranslations = mode === 'create'
    ? Object.values(secondaryDrafts).filter((draft) => draft.name.trim())
    : Object.values(translations.drafts).filter((draft) => draft.exists && draft.name.trim());
  const suggestions = useImageSuggestions({
    restaurantId,
    scopeKey: productId ?? 'create',
    query: {
      kind: 'PRODUCT',
      names: [form.name, ...matchingTranslations.map((draft) => draft.name)].filter((name) => name.trim()),
      descriptions: [form.description, ...matchingTranslations.map((draft) => draft.description)].filter((description) => description.trim()),
      categoryId: form.categoryId || undefined,
    },
    enabled: canManage && Boolean(form.categoryId) && (mode === 'create' || translations.status === 'loaded'),
    onChoose: () => { setPendingImageFile(null); setImageError(null); },
  });

  const addonsPreview = useAddonsPreview({
    restaurantId,
    productId: mode === 'edit' ? (productId ?? null) : null,
    groups: modifierGroups,
    locale: activeLocale === '__default__' ? (locales?.defaultLocale ?? 'en') : activeLocale,
    defaultLocale: locales?.defaultLocale ?? 'en',
    enabled: previewView === 'page',
    // Add-ons exist only in edit mode, so the saved sizes are the ones that matter.
    sizeIdsKey: (variants ?? [])
      .filter((variant) => variant.status === 'ACTIVE')
      .map((variant) => variant.id)
      .join(','),
  });

  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    // A reload replaces the snapshot a running save started from: that save's late response must not apply.
    saveGenerationRef.current += 1;
    setStatus('loading');
    setLoadError(null);
    try {
      const [menusData, categoriesData, localesData, productsData] = await Promise.all([
        menuApi.listMenus(restaurantId),
        menuApi.listCategories(restaurantId),
        settingsApi.getRestaurantLocales(restaurantId),
        menuApi.listProducts(restaurantId),
      ]);
      if (requestRef.current !== requestId) return; // superseded -- discard.

      setMenus(menusData);
      setCategories(categoriesData);
      setLocales(localesData);
      setAllProducts(productsData);

      if (mode === 'edit') {
        const found = productsData.find((candidate) => candidate.id === productId);
        if (!found) {
          setStatus('error');
          setLoadError(t('product.notFound'));
          return;
        }
        setProduct(found);
        setForm(toFormState(found));
        setBaseline(toFormState(found));
        if (translationErrorParam || imageErrorParam || sizeErrorParam) {
          // Redirected here straight after Create because one or more
          // secondary-locale translations and/or the image upload failed
          // to save (FT-1 correction 2 / FT-2, Section 5/14) -- the
          // Product itself is real and already created, never
          // duplicate-create it; just surface the failure(s) so the User
          // can retry below.
          const failures: string[] = [];
          if (translationErrorParam) {
            const failedLabels = translationErrorParam.split(',').map(localeLabel).join(', ');
            failures.push(t('product.failTranslation', { languages: failedLabels }));
          }
          if (imageErrorParam) {
            failures.push(t('product.failImage'));
          }
          if (sizeErrorParam) {
            failures.push(t('product.failSizes'));
          }
          setFormError(
            t('product.createdPartial', { problems: failures.join(t('menu.form.and')) }),
          );
        } else if (createdParam) {
          // FT-6B, Section 8: a fully successful Create now lands here
          // directly (see `handleSubmit` below) rather than back on Menu
          // Management -- this explicit notice keeps that redirect from
          // feeling like a silent, unexplained screen switch (the original
          // FT-2 correction's concern), while letting Staff configure
          // Modifiers/Presets immediately without a second navigation.
          setSaveNotice(t('product.createdNotice'));
        }
      } else {
        const preselected =
          initialCategoryIdParam && categoriesData.some((category) => category.id === initialCategoryIdParam)
            ? initialCategoryIdParam
            : (categoriesData[0]?.id ?? '');
        const initialForm: ProductFormState = {
          ...EMPTY_FORM,
          categoryId: preselected,
          displayOrder: String(nextDisplayOrder(productsData, preselected)),
        };
        setForm(initialForm);
        setBaseline(initialForm);
      }
      setStatus('loaded');
    } catch (error) {
      if (requestRef.current !== requestId) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setStatus('error');
      setLoadError(describeError(error));
    }
  }, [
    restaurantId,
    mode,
    productId,
    initialCategoryIdParam,
    translationErrorParam,
    imageErrorParam,
    sizeErrorParam,
    createdParam,
    t,
  ]);

  useEffect(() => {
    queueMicrotask(() => {
      void load();
    });
  }, [load]);

  // FT-2, Section 16: a local object-URL preview only ever exists for a
  // `pendingImageFile` (Create mode, before the Product exists). Computed
  // with `useMemo` rather than effect+state, so the URL is available on the
  // very same render as the file selection; the effect below only revokes
  // the previous URL once it's no longer used, never calls setState.
  const pendingImagePreviewUrl = useMemo(
    () => (pendingImageFile ? URL.createObjectURL(pendingImageFile) : null),
    [pendingImageFile],
  );
  useEffect(() => {
    return () => {
      if (pendingImagePreviewUrl) URL.revokeObjectURL(pendingImagePreviewUrl);
    };
  }, [pendingImagePreviewUrl]);

  function handleSelectImageFile(file: File) {
    const validationError = validateImageFile(file);
    if (validationError) {
      setImageError(validationError);
      return;
    }
    setImageError(null);
    suggestions.reset();
    if (mode === 'create') {
      // No Product exists yet -- keep the file locally; `handleSubmit`
      // uploads it right after Create succeeds (Section 14).
      setPendingImageFile(file);
      return;
    }
    if (productId) {
      void uploadImageNow(productId, file);
    }
  }

  async function uploadImageNow(id: string, file: File) {
    setImageUploadBusy(true);
    setImageError(null);
    try {
      const result = await menuApi.uploadProductImage(restaurantId, id, file);
      setProduct((prev) =>
        prev ? { ...prev, primaryImageAssetPath: result.primaryImageAssetPath } : prev,
      );
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setImageError(describeError(error));
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleRemoveImage() {
    if (suggestions.pending || suggestions.stale) {
      suggestions.reset();
      setImageError(null);
      return;
    }
    suggestions.reset();
    if (mode === 'create') {
      // Nothing persisted yet -- just drop the local selection.
      setPendingImageFile(null);
      return;
    }
    if (!productId) return;
    setImageUploadBusy(true);
    setImageError(null);
    try {
      await menuApi.removeProductImage(restaurantId, productId);
      setProduct((prev) => (prev ? { ...prev, primaryImageAssetPath: null } : prev));
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setImageError(describeError(error));
    } finally {
      setImageUploadBusy(false);
    }
  }

  const categoryGroups = useMemo(() => {
    const byMenu = new Map<string, Category[]>();
    for (const category of categories) {
      const list = byMenu.get(category.menuId) ?? [];
      list.push(category);
      byMenu.set(category.menuId, list);
    }
    return menus
      .map((menu) => ({ menu, categories: byMenu.get(menu.id) ?? [] }))
      .filter((group) => group.categories.length > 0);
  }, [menus, categories]);

  const selectedCategory = categories.find((category) => category.id === form.categoryId);
  // Suggestions are picked from the same menu as this product (the Guest cart only offers that menu's dishes).
  const menuCategoryIds = new Set(
    categories
      .filter((category) => category.menuId === selectedCategory?.menuId)
      .map((category) => category.id),
  );
  const sameMenuProducts = allProducts.filter((candidate) => menuCategoryIds.has(candidate.categoryId));
  // Phase 6A-4: Back returns to the context the URL carries -- the same Menu, Category or All products, search and
  // filters -- once its ids are confirmed by the loaded catalogue (an unknown, deleted or mismatched id is dropped,
  // the filters stay). A direct editor link with no context keeps the earlier behaviour: the product's own Category.
  const carriedContext = useMemo(
    () => resolveMenuContext(urlContext, { menus, categories }),
    [urlContext, menus, categories],
  );
  const returnContext: MenuContext =
    carriedContext.menuId === null && selectedCategory
      ? { menuId: selectedCategory.menuId, categoryId: selectedCategory.id, filters: carriedContext.filters }
      : carriedContext;
  const backHref = menuPageHref(restaurantId, returnContext);

  // Phase 6A-10 PR 2 (DEC-079): the optional Product Navigator works on the catalogue this page already loaded (no request
  // of its own). Edit mode only: a product being created has no place in the list yet. `product` is the editor's own, newest
  // copy of the product, so a name / Category / availability saved here shows in the navigator at once.
  const navigatorCatalogue = useMemo(
    () => (mode === 'edit' ? scopeCatalogue({ categories, products: allProducts, current: product }) : null),
    [mode, categories, allProducts, product],
  );
  const navigatorMenuName = menus.find((menu) => menu.id === navigatorCatalogue?.menuId)?.translation.name ?? '';

  // ---- unsaved state (Phase 6A-1) -------------------------------------------------------------------------------
  // What the header Save would write: field changes against the server snapshot, plus a staged image choice. In
  // create mode the whole form is unsaved work, so typed secondary-language text, size drafts and a picked image count.
  const headerDirty =
    hasProductChanges(baseline, form) ||
    suggestions.pending !== null ||
    suggestions.stale ||
    (mode === 'create' &&
      (pendingImageFile !== null ||
        sizeDrafts.length > 0 ||
        Object.values(secondaryDrafts).some((draft) => draft.name.trim() !== '' || draft.description.trim() !== '')));
  // Sections that save with their own button but hold typed text that has not been saved yet (edit mode).
  const unsavedSections: string[] = [];
  if (mode === 'edit' && translations.unsavedLocales.length > 0) unsavedSections.push(t('menu.form.contentLanguages'));
  if (mode === 'edit' && suggestionsDirty) unsavedSections.push(t('suggestions.product.title'));
  const hasUnsavedWork = headerDirty || unsavedSections.length > 0;
  // A save in flight is also something not to walk away from.
  useUnsavedChangesGuard(hasUnsavedWork || isSubmitting || savePending, t('product.leaveConfirm'));

  // When the running size writes have settled the Save is released (`ready`) in a later task, so the size write's own
  // state updates (the derived price, the new snapshot) are committed first; the submit then reads them, not stale ones.
  useEffect(() => {
    if (savePhase !== 'waiting' || sizeWriteBusy) return;
    const timer = setTimeout(() => setSavePhase((phase) => (phase === 'waiting' ? 'ready' : phase)), 0);
    return () => clearTimeout(timer);
  }, [savePhase, sizeWriteBusy]);
  useEffect(() => {
    if (savePhase !== 'ready') return;
    formRef.current?.requestSubmit(); // `handleSubmit` leaves `ready` at once
    // A form the browser refuses to submit never reaches it: do not stay disabled.
    const timer = setTimeout(() => setSavePhase((phase) => (phase === 'ready' ? 'idle' : phase)), 0);
    return () => clearTimeout(timer);
  }, [savePhase]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || imageUploadBusy || submitLockRef.current) return;
    if (sizeWritesRef.current > 0) {
      // A size write is still running: it changes the Product price on the Backend. Hold this Save (nothing typed is
      // lost) and submit again from the settled state once it finishes (the effects above `handleSubmit`).
      setSavePhase('waiting');
      return;
    }
    setSavePhase('idle');
    if (suggestions.stale) {
      setImageError(t('menu.image.selectionStale'));
      setFocusTarget({ id: 'product-image-feedback', field: false });
      return;
    }

    const plan = mode === 'edit' ? planProductWrite(baseline, form) : null;
    if (mode === 'edit' && sizeReadState !== 'loaded' && plan?.fields.includes('basePrice')) {
      setFormError(t('product.priceSizesUnavailable'));
      setSaveNotice(null);
      setFocusTarget({ id: 'product-form-feedback', field: false });
      return;
    }
    // Keep the existing validation rules, but report fields in their visual order.
    const errors: Record<string, string> = {};
    if (form.name.trim() === '') errors['product-name'] = t('menu.tr.nameRequired');
    if (!MONEY_DECIMAL_PATTERN.test(form.basePrice)) errors['product-basePrice'] = t('product.priceInvalid');
    // Edit mode writes only what changed (`plan`); an untouched discount is not re-judged against an untouched price.
    if (form.discountMode !== 'NONE' && (plan === null || discountNeedsValidation(plan, form))) {
      const discountError = validateDiscountForm({
        type: form.discountMode,
        value: form.discountValue,
        basePrice: form.basePrice,
        startsOn: form.discountStartsOn,
        endsOn: form.discountEndsOn,
      });
      if (discountError) {
        const id = discountError === 'datesOrder' ? 'product-discount-ends'
          : discountError === 'dateInvalid' ? (!/^\d{4}-\d{2}-\d{2}$/.test(form.discountStartsOn) && form.discountStartsOn !== '' ? 'product-discount-starts' : 'product-discount-ends')
          : 'product-discount-value';
        errors[id] = t(`product.discount.error.${discountError}` as const);
      }
    }
    if (form.categoryId === '') errors['product-category'] = t('product.categoryRequired');
    setFieldErrors(errors);
    const firstInvalid = Object.keys(errors)[0];
    if (firstInvalid) {
      setFormError(null);
      setSaveNotice(null);
      if (firstInvalid === 'product-name') setActiveLocale('__default__');
      setFocusTarget({ id: firstInvalid, field: true });
      return;
    }
    const displayOrder = Number(form.displayOrder);
    if (!Number.isInteger(displayOrder) || displayOrder < 0) {
      setFormError(t('menu.form.displayOrderInvalid'));
      setFocusTarget({ id: 'product-form-feedback', field: false });
      return;
    }

    // Nothing to write: say so instead of sending a request that changes nothing.
    if (plan !== null && plan.fields.length === 0 && plan.availability === null && suggestions.pending === null) {
      setFormError(null);
      setSaveNotice(t('product.noChanges'));
      return;
    }

    submitLockRef.current = true;
    const generation = ++saveGenerationRef.current;
    // What the Sizes section had confirmed when this save began (see `sizePriceConfirmedDuring`).
    const sizePriceAtStart = sizePriceRef.current;
    const isCurrent = () => mountedRef.current && saveGenerationRef.current === generation;
    setIsSubmitting(true);
    setFormError(null);
    setSaveNotice(null);
    try {
      if (mode === 'create') {
        const created = await menuApi.createProduct(restaurantId, {
          categoryId: form.categoryId,
          name: form.name,
          description: form.description.trim() === '' ? null : form.description,
          status: form.status,
          availability: form.availability,
          basePrice: form.basePrice,
          displayOrder,
          allowCustomerNotes: form.allowCustomerNotes,
          featured: form.featured,
          ...(form.discountMode === 'NONE' ? {} : { discount: toDiscountInput(form) }),
        });

        // Secondary-locale translations are only created once the Product
        // itself exists (FT-1 correction 2, Section 4): PUT each entered
        // draft now, using the Product id the create call just returned. A
        // blank draft is skipped entirely -- never PUT an empty translation
        // (Section 5).
        const translationFailures: string[] = [];
        for (const [locale, draft] of Object.entries(secondaryDrafts)) {
          if (draft.name.trim() === '') continue;
          try {
            await menuApi.putProductTranslation(restaurantId, created.id, locale, {
              name: draft.name.trim(),
              description: draft.description.trim() === '' ? null : draft.description.trim(),
            });
          } catch (translationError) {
            if (isUnauthenticatedError(translationError)) {
              redirectToLogin();
              return;
            }
            translationFailures.push(locale);
          }
        }

        // The selected image (if any) is only uploaded once the Product
        // exists, exactly like a secondary translation (FT-2, Section 14).
        let imageUploadFailed = false;
        if (pendingImageFile || suggestions.pending) {
          try {
            if (pendingImageFile) {
              await menuApi.uploadProductImage(restaurantId, created.id, pendingImageFile);
            } else if (suggestions.pending) {
              if (translationFailures.length) {
                imageUploadFailed = true;
              } else {
                await assignFoodImage(restaurantId, 'PRODUCT', created.id, suggestions.pending, null);
              }
            }
          } catch (imageUploadError) {
            if (isUnauthenticatedError(imageUploadError)) {
              redirectToLogin();
              return;
            }
            imageUploadFailed = true;
          }
        }

        // Sizes typed in the Sizes section are created now (DEC-041); the Backend keeps the
        // Product price equal to the cheapest one. The first size is the default.
        let sizesFailed = false;
        for (const [index, draft] of sizeDrafts.entries()) {
          try {
            const createdSize = await menuApi.createProductVariant(restaurantId, created.id, {
              name: draft.name,
              status: 'ACTIVE',
              price: draft.price,
              displayOrder: index,
              isDefault: index === 0,
            });
            for (const [locale, text] of Object.entries(draft.translations)) {
              await menuApi.putProductVariantTranslation(restaurantId, created.id, createdSize.id, locale, {
                name: text,
              });
            }
          } catch (sizeError) {
            if (isUnauthenticatedError(sizeError)) {
              redirectToLogin();
              return;
            }
            sizesFailed = true;
            break;
          }
        }

        // The Product itself was created successfully either way -- never
        // duplicate-create it on retry (Section 5). A partial translation
        // and/or image failure sends the User to the Product Edit route
        // (with the failure carried over as query params) so they can
        // retry there without hiding that the Product is real and already
        // saved.
        //
        // FT-6B, Section 8: full success ALSO now lands on the Product
        // Edit route (revising the earlier FT-2 correction that returned
        // to Menu Management instead) -- Modifiers/Presets can only be
        // configured once the Product exists, so redirecting straight to
        // Edit lets Staff do that immediately without a second navigation.
        // The `created=1` param drives an explicit "Product created"
        // notice (above) so this still reads as an intentional landing,
        // never a silent, unexplained screen switch.
        // The user may have left while the follow-up writes ran: never pull them back to the new product's page.
        if (!isCurrent()) return;
        const failureParams = new URLSearchParams();
        if (translationFailures.length > 0) {
          failureParams.set('translationError', translationFailures.join(','));
        }
        if (imageUploadFailed) {
          failureParams.set('imageError', '1');
        }
        if (sizesFailed) {
          failureParams.set('sizeError', '1');
        }
        if (failureParams.size === 0) {
          failureParams.set('created', '1');
        }
        // Phase 6A-4: the way back to the list the user started from travels with the landing URL.
        router.replace(
          withMenuContext(
            `/staff/restaurants/${restaurantId}/menu/products/${created.id}`,
            carriedContext,
            { categoryId: created.categoryId, ...Object.fromEntries(failureParams) },
          ),
        );
        return;
      }

      if (!productId || plan === null) return;

      // 1. Only the fields the user changed. No generic write at all when only availability / an image changed.
      let updated: Product | null = null;
      if (plan.fields.length > 0) {
        updated = await menuApi.updateProduct(restaurantId, productId, plan.patch);
      }

      // 2. Availability: only through its own endpoint, only when the user changed it, and not when the server
      //    already holds that value. An availability the user did not touch is never written.
      const availabilityToWrite = shouldWriteAvailability(plan, updated?.availability ?? null);
      let writtenAvailability: ProductAvailability | null = null;
      let availabilityWarning: string | null = null;
      if (availabilityToWrite !== null) {
        try {
          const availabilityResult = await menuApi.updateProductAvailability(restaurantId, productId, availabilityToWrite);
          writtenAvailability = availabilityResult.availability;
        } catch (availabilityError) {
          if (isUnauthenticatedError(availabilityError)) {
            redirectToLogin();
            return;
          }
          availabilityWarning = describeError(availabilityError);
        }
      } else if (plan.availability !== null) {
        writtenAvailability = plan.availability; // the generic write's response already shows the requested value
      }

      // A confirmed server answer is the truth about the image, including an explicit `null` (removed elsewhere): only
      // when the server was not asked (no generic write) does the editor's own last-known path stand.
      const confirmedImageAssetPath = updated ? updated.primaryImageAssetPath : (product?.primaryImageAssetPath ?? null);
      let finalImageAssetPath = confirmedImageAssetPath;
      let imageAssignmentFailed = false;
      let imageAssignmentNotice: 'menu.image.uncertain' | 'menu.image.conflict' | 'menu.image.savedWithoutSuggested' =
        'menu.image.savedWithoutSuggested';
      if (suggestions.pending) {
        const chosen = suggestions.pending;
        const readServerAssetPath = async () => {
          const rows = await menuApi.listProducts(restaurantId, updated?.categoryId ?? product?.categoryId);
          const row = rows.find((candidate) => candidate.id === productId);
          if (!row) throw new Error('product not in the answer');
          return row.primaryImageAssetPath;
        };
        let expectedAssetPath = confirmedImageAssetPath;
        let assignmentSettled = false;

        // Phase 6A-8 (stabilization): an earlier attempt of this same choice whose outcome could not be read is
        // resolved by an authoritative read BEFORE any assignment is sent -- it may already be applied.
        const unresolved = unresolvedAssignRef.current;
        if (isUnresolvedFor(unresolved, productId, chosen.assetPath)) {
          const check = await preflightUnresolvedAssignment({ unresolved, readServerAssetPath });
          if (check.outcome === 'applied') {
            unresolvedAssignRef.current = null;
            finalImageAssetPath = check.assetPath;
            if (isCurrent()) { setImageError(null); suggestions.reset(); }
            assignmentSettled = true;
          } else if (check.outcome === 'unreadable') {
            // Still unknown: keep the choice and the unresolved state; nothing is written.
            imageAssignmentFailed = true;
            imageAssignmentNotice = 'menu.image.uncertain';
            if (isCurrent()) setImageError(t('menu.image.uncertain'));
            assignmentSettled = true;
          } else if (check.outcome === 'conflict') {
            // A different image is confirmed. Its path becomes the precondition of the next, deliberate Save.
            unresolvedAssignRef.current = null;
            finalImageAssetPath = check.serverAssetPath;
            imageAssignmentFailed = true;
            imageAssignmentNotice = 'menu.image.conflict';
            if (isCurrent()) setImageError(t('menu.image.conflict'));
            assignmentSettled = true;
          } else {
            unresolvedAssignRef.current = null;
            expectedAssetPath = check.expectedAssetPath;
          }
        } else if (unresolved !== null) {
          unresolvedAssignRef.current = null; // another target or another choice: the old state does not apply
        }

        if (!assignmentSettled) {
          try {
            const image = await assignFoodImage(restaurantId, 'PRODUCT', productId, chosen, expectedAssetPath);
            finalImageAssetPath = image.assetPath;
            if (isCurrent()) setImageError(null);
            if (isCurrent()) suggestions.reset();
          } catch (error) {
            if (isUnauthenticatedError(error)) { redirectToLogin(); return; }
            // Phase 6A-8: a failed assignment never drops the choice. The Backend's own image path settles whether it
            // did happen after all (a lost answer); otherwise the choice stays selected, Save retries only the image
            // (the fields above are already the new baseline) and the path the Backend holds becomes its precondition.
            // An answer that cannot be read leaves the assignment unresolved, to be read first by the next Save.
            const recovery = await reconcileImageAssignment({
              failure: error,
              chosenAssetPath: chosen.assetPath,
              readServerAssetPath,
            });
            unresolvedAssignRef.current = unresolvedAfter(recovery, {
              targetId: productId, chosenAssetPath: chosen.assetPath, expectedAssetPath,
            });
            if (recovery.outcome === 'applied') {
              finalImageAssetPath = recovery.assetPath;
              if (isCurrent()) { setImageError(null); suggestions.reset(); }
            } else {
              imageAssignmentFailed = true;
              if (recovery.uncertain) imageAssignmentNotice = 'menu.image.uncertain';
              if (recovery.serverAssetPath !== undefined) finalImageAssetPath = recovery.serverAssetPath;
              if (isCurrent()) setImageError(recovery.uncertain ? t('menu.image.uncertain') : describeError(error));
            }
          }
        }
      } else {
        unresolvedAssignRef.current = null; // the choice is gone (cancelled): nothing is unresolved any more
      }

      // 3. Late response: the user left, or a reload replaced the snapshot this save started from.
      if (!isCurrent()) return;

      // 4. Reconcile: every server-confirmed value becomes the new baseline; what the server did not confirm (a failed
      //    availability write) stays in the form, still unsaved.
      const reconciled = reconcileAfterSave(baseline, form, {
        updated,
        availability: { requested: plan.availability, written: writtenAvailability, failed: availabilityWarning !== null },
      });
      // Applied now, against the latest confirmed state: a size write confirmed while the writes above were running is
      // newer than every answer this save received (and than the snapshot it started from), so its price wins. With no
      // such write the answers stand, so a fresh server price is never replaced by an older loaded size snapshot.
      const sizePrice = sizePriceConfirmedDuring(sizePriceAtStart, sizePriceRef.current);
      const withSizePrice = (state: ProductFormState): ProductFormState =>
        sizePrice === null ? state : { ...state, basePrice: sizePrice };
      const row = updated ?? product;
      if (row) {
        const finalProduct: Product = {
          ...row,
          basePrice: sizePrice ?? row.basePrice,
          availability: reconciled.baseline.availability,
          primaryImageAssetPath: finalImageAssetPath,
        };
        setProduct(finalProduct);
      }
      setBaseline(withSizePrice(reconciled.baseline));
      setForm(withSizePrice(reconciled.form));
      if (availabilityWarning) setFocusTarget({ id: 'product-save-notice', field: false });
      else if (imageAssignmentFailed) setFocusTarget({ id: 'product-image-feedback', field: false });
      setSaveNotice(
        availabilityWarning
          ? t('product.availabilityFailed', { reason: availabilityWarning })
          : imageAssignmentFailed
            ? t(imageAssignmentNotice)
            : reconciled.availabilityChangedElsewhere
              ? t('product.savedAvailabilityElsewhere', {
                  state: reconciled.baseline.availability === 'SOLD_OUT' ? t('menu.badge.soldOut') : t('menu.badge.available'),
                })
              : t('product.saved'),
      );
    } catch (submitError) {
      if (isUnauthenticatedError(submitError)) {
        redirectToLogin();
        return;
      }
      if (!isCurrent()) return;
      setFocusTarget({ id: 'product-form-feedback', field: false });
      if (submitError instanceof ApiError) {
        if (submitError.code === 'PRODUCT_NOT_FOUND') {
          setFormError(t('product.gone'));
          return;
        }
        if (submitError.code === 'CATEGORY_NOT_FOUND') {
          setFormError(t('product.categoryGone'));
          return;
        }
      }
      setFormError(describeError(submitError));
    } finally {
      submitLockRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  }

  if (status === 'loading') {
    return (
      <Card>
        <LoadingState label={t('product.loading')} />
      </Card>
    );
  }

  if (status === 'error') {
    return (
      <Card className="flex flex-col gap-3">
        <Alert variant="error">{loadError}</Alert>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
          <Button asChild variant="secondary">
            <Link href={menuPageHref(restaurantId, urlContext)}>
              {t('product.backToMenu')}
            </Link>
          </Button>
        </div>
      </Card>
    );
  }

  const isBusy = isSubmitting || savePending || !canManage || imageUploadBusy;
  const displayImageUrl = pendingImagePreviewUrl ?? resolveAssetUrl(suggestions.pending?.assetPath ?? product?.primaryImageAssetPath);
  const hasRemovableImage = Boolean(suggestions.pending || suggestions.stale) ||
    (mode === 'create' ? pendingImageFile !== null : product?.primaryImageAssetPath != null);

  // ---- live preview: the form as guests would see it, in the language being edited ----
  const defaultLocaleCode = locales?.defaultLocale ?? 'en';
  const previewLocale = activeLocale === '__default__' ? defaultLocaleCode : activeLocale;
  const secondaryDraftText =
    activeLocale === '__default__'
      ? null
      : mode === 'create'
        ? (secondaryDrafts[activeLocale] ?? null)
        : (translations.drafts[activeLocale] ?? null);
  const secondaryHasName = secondaryDraftText !== null && secondaryDraftText.name.trim() !== '';
  const previewName = secondaryHasName ? secondaryDraftText.name : form.name;
  const previewDescription = secondaryHasName ? secondaryDraftText.description : form.description;
  const previewDiscountResult =
    form.discountMode !== 'NONE' && form.discountEnabled
      ? previewDiscount(form.basePrice, form.discountMode, form.discountValue)
      : null;
  const discountIsOn = form.discountMode !== 'NONE' && form.discountEnabled;
  // Saved sizes in edit mode; the not-yet-saved drafts in create mode.
  const sizeSource: ProductVariant[] =
    mode === 'create'
      ? sizeDrafts.map((draft, index) => ({
          id: draft.key,
          status: 'ACTIVE' as const,
          name: draft.name,
          price: draft.price,
          displayOrder: index,
          isDefault: index === 0,
          discountApplies: true,
          canDelete: true,
        }))
      : (variants ?? []);
  const sizePriceUnknown = mode === 'edit' && sizeReadState !== 'loaded';
  const activeSizes = sizeSource.filter((variant) => variant.status === 'ACTIVE');
  const cheapestSize = activeSizes.reduce<ProductVariant | null>(
    (best, variant) => best === null || toMinorUnits(variant.price) < toMinorUnits(best.price) ? variant : best,
    null,
  );
  // The sizes as a guest sees them: each size's own price, discounted only where the discount applies.
  const previewVariants: PublicMenuVariant[] = sizeSource
    .filter((variant) => variant.status === 'ACTIVE')
    .map((variant) => {
      const discount =
        discountIsOn && variant.discountApplies && form.discountMode !== 'NONE'
          ? previewDiscount(variant.price, form.discountMode, form.discountValue)
          : null;
      const localized =
        variantNames.locale !== null && variantNames.locale === previewLocale
          ? (variantNames.names[variant.id] ?? '')
          : '';
      return {
        id: variant.id,
        name: localized.trim() !== '' ? localized : variant.name,
        price: variant.price,
        discountedPrice: discount ? discount.discountedPrice : null,
        isDefault: variant.isDefault,
      };
    });
  const previewGuestDiscount: PublicProductDiscount | null = previewDiscountResult
    ? {
        type: form.discountMode === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED_AMOUNT',
        value: form.discountValue.trim(),
        amountOff: previewDiscountResult.unitDiscount,
        discountedPrice: previewDiscountResult.discountedPrice,
        endsOn: form.discountEndsOn === '' ? null : form.discountEndsOn,
      }
    : null;

  const sections: { id: string; label: string }[] = [
    { id: 'product-section-basics', label: t('product.nav.basics') },
    { id: 'product-section-pricing', label: t('product.nav.pricing') },
    { id: 'product-section-sizes', label: t('product.nav.sizes') },
    { id: 'product-section-visibility', label: t('product.nav.visibility') },
    { id: 'product-section-addons', label: t('product.nav.addons') },
    { id: 'product-section-suggestions', label: t('suggestions.product.title') },
  ];
  // A section pill / in-page link scrolls the section to just below the sticky header. The offset is the header's measured
  // height (`--product-header-h`, the same value the sticky Guest preview uses; each section card carries it as its
  // `scroll-margin-top`), not a fixed 160 px, so a header that wraps onto more lines never covers the top of a section.
  function scrollToSection(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function changeCategory(categoryId: string) {
    setForm((prev) => ({
      ...prev,
      categoryId,
      // Moving a product to another Category puts it at the end of that Category.
      displayOrder:
        categoryId === baseline.categoryId
          ? baseline.displayOrder
          : String(nextDisplayOrder(allProducts, categoryId)),
    }));
  }

  return (
    <form ref={formRef} noValidate onSubmit={handleSubmit} onChangeCapture={(event) => {
      const id = (event.target as HTMLElement).id;
      setFieldErrors((previous) => {
        if (!previous[id] && !(id === 'product-discount-starts' && previous['product-discount-ends'])) return previous;
        const next = { ...previous };
        delete next[id];
        if (id === 'product-discount-starts') delete next['product-discount-ends'];
        return next;
      });
    }} className="flex flex-col gap-5">
      {/* Always-visible header: where you are, what you can jump to, and Save. */}
      <div ref={observeHeader} className="sticky top-2 z-20 flex flex-col gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {/* Back to Menu, then (desktop, edit mode) the optional Product Navigator: it adds controls to this row only, so
                the header keeps its height and the editor and Guest preview columns keep their widths. */}
            <div className="flex flex-wrap items-center gap-2">
            <Link href={backHref}
              className="group inline-flex min-h-9 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-primary shadow-sm transition-colors hover:border-primary/30 hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
              <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"
                  strokeLinejoin="round" className="size-4 rtl:rotate-180">
                  <path d="M19 12H5m7 7-7-7 7-7" />
                </svg>
              </span>
              {t('product.backToMenu')}
            </Link>
            {navigatorCatalogue && product ? (
              <ProductNavigator
                catalogue={navigatorCatalogue}
                currentProductId={product.id}
                menuName={navigatorMenuName}
                hrefFor={(target) =>
                  withMenuContext(`/staff/restaurants/${restaurantId}/menu/products/${target.id}`, carriedContext, {
                    categoryId: target.categoryId,
                  })
                }
              />
            ) : null}
            </div>
            <h1 className="mt-0.5 truncate text-lg font-semibold text-foreground">
              {mode === 'create'
                ? t('product.createTitle')
                : t('product.editTitle', {
                    name: `\u2068${product?.translation.name ?? t('product.fallbackName')}\u2069`,
                  })}
            </h1>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            {/* Truthful save state: always mounted (a live region must exist before its text changes). */}
            <span aria-live="polite" data-testid="product-save-state" className="flex flex-col text-xs font-medium text-warning">
              {headerDirty ? (
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
                  {t('product.unsaved.header')}
                </span>
              ) : null}
              {unsavedSections.length > 0 ? (
                <span>{t('product.unsaved.in', { sections: unsavedSections.join(' · ') })}</span>
              ) : null}
            </span>
            {saveNotice ? (
              <span id="product-save-notice" tabIndex={-1} role="status" className="text-sm text-success">
                {saveNotice}
              </span>
            ) : null}
            <Button type="submit" disabled={isBusy} className="hidden lg:inline-flex">
              {isSubmitting || savePending
                ? t('common.saving')
                : mode === 'create'
                  ? t('product.createContinue')
                  : t('menu.form.saveChanges')}
            </Button>
          </div>
        </div>
        <nav aria-label={t('product.nav.label')} className="flex gap-1.5 overflow-x-auto lg:flex-wrap">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              onClick={() => scrollToSection(section.id)}
              className="min-h-11 min-w-11 shrink-0 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-secondary-foreground outline-none transition-colors hover:border-primary hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            >
              {section.label}
            </button>
          ))}
        </nav>
      </div>

      {!canManage ? (
        <Alert variant="info">{t('guard.noPermission.menuManage')}</Alert>
      ) : null}

      {formError ? <div id="product-form-feedback" tabIndex={-1}><Alert variant="error">{formError}</Alert></div> : null}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          {/* 1. Basics: image, then the name and description per language. */}
          <Card id="product-section-basics" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)] flex flex-col gap-6">
            <FormSection title={t('menu.form.image')}>
              <div id="product-image-feedback" tabIndex={-1}>
              <ImageField
                idPrefix="product"
                imageUrl={displayImageUrl}
                onSelectFile={handleSelectImageFile}
                onRemove={hasRemovableImage ? () => void handleRemoveImage() : undefined}
                isBusy={isBusy}
                error={imageError}
                suggestions={canManage ? suggestions : undefined}
                hasSavedImage={product?.primaryImageAssetPath != null}
                selectLabel={displayImageUrl ? t('menu.form.replaceImage') : t('menu.form.chooseImage')}
                helperText={
                  mode === 'create'
                    ? t('product.imageHintCreate')
                    : t('menu.form.imageHint')
                }
              />
              </div>
              {mode === 'edit' ? <SaveModeNote kind="immediate" /> : null}
            </FormSection>

            {mode === 'create' ? (
              <ProductCreateLanguages
                form={form}
                setForm={setForm}
                isBusy={isBusy}
                locales={locales}
                secondaryDrafts={secondaryDrafts}
                setSecondaryDrafts={setSecondaryDrafts}
                activeLocale={activeLocale}
                onActiveLocaleChange={setActiveLocale}
                nameError={fieldErrors['product-name']}
              />
            ) : (
              <ProductTranslationSection
                locales={locales}
                form={form}
                setForm={setForm}
                isBusy={isBusy}
                translations={translations}
                secondaryLocales={secondaryLocales}
                activeLocale={activeLocale}
                onActiveLocaleChange={setActiveLocale}
                nameError={fieldErrors['product-name']}
              />
            )}
          </Card>

          {/* 2. Pricing and discount. */}
          <Card id="product-section-pricing" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)]">
            <FormSection title={t('product.section.pricing')}>
              {mode === 'edit' ? <SaveModeNote kind="header" /> : null}
              {sizePriceUnknown ? (
                <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                  <span role="status">{sizeReadState === 'loading' ? t('variants.loading') : t('product.priceSizesUnavailable')}</span>
                  {sizeReadState === 'error' ? <a href="#product-section-sizes" className="font-semibold text-primary underline underline-offset-2">{t('product.retrySizes')}</a> : null}
                </div>
              ) : cheapestSize ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p id="product-size-price" className="text-sm font-medium text-foreground">
                    {t('product.priceFrom')} <bdi>{cheapestSize.price} {currencyCode}</bdi>
                  </p>
                  <a href="#product-section-sizes" className="text-sm font-semibold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                    {t('product.editSizes')}
                  </a>
                </div>
              ) : (
                <FormField label={t('product.price', { currency: currencyCode })} htmlFor="product-basePrice" error={fieldErrors['product-basePrice']}>
                  <Input
                    id="product-basePrice"
                    aria-invalid={!!fieldErrors['product-basePrice']}
                    aria-describedby={fieldErrors['product-basePrice'] ? 'product-basePrice-error' : undefined}
                    inputMode="decimal"
                    dir="ltr"
                    required
                    value={form.basePrice}
                    onChange={(event) => setForm((prev) => ({ ...prev, basePrice: event.target.value }))}
                    disabled={isBusy}
                  />
                </FormField>
              )}

              <div className="mt-1 flex flex-col gap-4 border-t border-border pt-4">
                <FormField label={t('product.discount.type')} htmlFor="product-discount-type">
                  <Select
                    id="product-discount-type"
                    value={form.discountMode}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        discountMode: event.target.value as ProductFormState['discountMode'],
                      }))
                    }
                    disabled={isBusy}
                  >
                    <option value="NONE">{t('product.discount.none')}</option>
                    <option value="PERCENTAGE">{t('product.discount.percentage')}</option>
                    <option value="FIXED_AMOUNT">{t('product.discount.fixed')}</option>
                  </Select>
                </FormField>

                {form.discountMode !== 'NONE' ? (
                  <>
                    <FormField
                      label={
                        form.discountMode === 'PERCENTAGE'
                          ? t('product.discount.valuePercent')
                          : t('product.discount.valueFixed', { currency: currencyCode })
                      }
                      htmlFor="product-discount-value"
                      error={fieldErrors['product-discount-value']}
                    >
                      <Input
                        id="product-discount-value"
                        aria-invalid={!!fieldErrors['product-discount-value']}
                        aria-describedby={fieldErrors['product-discount-value'] ? 'product-discount-value-error' : undefined}
                        inputMode="decimal"
                        dir="ltr"
                        value={form.discountValue}
                        onChange={(event) =>
                          setForm((prev) => ({ ...prev, discountValue: event.target.value }))
                        }
                        disabled={isBusy}
                      />
                    </FormField>

                    <SwitchRow
                      label={t('product.discount.enabled')}
                      hint={t('product.discount.enabledHint')}
                      checked={form.discountEnabled}
                      disabled={isBusy}
                      onChange={(next) => setForm((prev) => ({ ...prev, discountEnabled: next }))}
                    />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <FormField label={t('product.discount.startsOn')} htmlFor="product-discount-starts" error={fieldErrors['product-discount-starts']}>
                        <Input
                          id="product-discount-starts"
                          aria-invalid={!!fieldErrors['product-discount-starts']}
                          aria-describedby={fieldErrors['product-discount-starts'] ? 'product-discount-starts-error' : undefined}
                          type="date"
                          dir="ltr"
                          value={form.discountStartsOn}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, discountStartsOn: event.target.value }))
                          }
                          disabled={isBusy}
                        />
                      </FormField>
                      <FormField label={t('product.discount.endsOn')} htmlFor="product-discount-ends" error={fieldErrors['product-discount-ends']}>
                        <Input
                          id="product-discount-ends"
                          aria-invalid={!!fieldErrors['product-discount-ends']}
                          aria-describedby={fieldErrors['product-discount-ends'] ? 'product-discount-ends-error' : undefined}
                          type="date"
                          dir="ltr"
                          value={form.discountEndsOn}
                          onChange={(event) =>
                            setForm((prev) => ({ ...prev, discountEndsOn: event.target.value }))
                          }
                          disabled={isBusy}
                        />
                      </FormField>
                    </div>
                    <p className="text-xs text-muted-foreground">{t('product.discount.datesHint')}</p>

                    {!sizePriceUnknown ? <DiscountPreview
                      currencyCode={currencyCode}
                      basePrice={form.basePrice}
                      type={form.discountMode}
                      value={form.discountValue}
                      savedDiscount={product?.discount ?? null}
                    /> : null}
                  </>
                ) : null}
              </div>
            </FormSection>
          </Card>

          {/* 3. Sizes: configured on the saved product, in this same page (DEC-041). */}
          <Card id="product-section-sizes" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)] flex flex-col gap-6">
            {mode === 'edit' && productId ? <SaveModeNote kind="immediate" /> : null}
            {mode === 'edit' && productId ? (
              <VariantsSection
                restaurantId={restaurantId}
                productId={productId}
                currencyCode={currencyCode}
                canManage={canManage}
                discountConfigured={form.discountMode !== 'NONE'}
                locales={locales}
                contentLocale={activeLocale}
                onVariantsChange={handleVariantsChange}
                onReadStateChange={setSizeReadState}
                onWriteStateChange={handleSizeWrite}
                onNamesChange={handleVariantNames}
              />
            ) : (
              <DraftSizes
                currencyCode={currencyCode}
                locales={locales}
                contentLocale={activeLocale}
                drafts={sizeDrafts}
                onChange={handleDraftsChange}
              />
            )}
          </Card>

          {/* 4. Where it lives and who sees it: one place, switches for the on/off facts. */}
          <Card id="product-section-visibility" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)]">
            <FormSection title={t('product.section.visibility')}>
              {mode === 'edit' ? <SaveModeNote kind="header" /> : null}
              <FormField label={t('product.category')} htmlFor="product-category" error={fieldErrors['product-category']}>
                <Select
                  id="product-category"
                  aria-invalid={!!fieldErrors['product-category']}
                  aria-describedby={fieldErrors['product-category'] ? 'product-category-error' : undefined}
                  required
                  value={form.categoryId}
                  onChange={(event) => changeCategory(event.target.value)}
                  disabled={isBusy}
                >
                  {form.categoryId === '' ? <option value="">{t('product.selectCategory')}</option> : null}
                  {categoryGroups.map((group) => (
                    <optgroup key={group.menu.id} label={group.menu.translation.name}>
                      {group.categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.translation.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </Select>
              </FormField>

              <div className="flex flex-col divide-y divide-border rounded-lg border border-border px-4">
                <SwitchRow
                  label={t('product.switch.active')}
                  hint={form.status === 'INACTIVE' ? t('product.inactiveHint') : t('product.switch.activeHint')}
                  checked={form.status === 'ACTIVE'}
                  disabled={isBusy}
                  onChange={(next) =>
                    setForm((prev) => ({ ...prev, status: next ? 'ACTIVE' : 'INACTIVE' }))
                  }
                />
                <SwitchRow
                  label={t('product.switch.available')}
                  hint={t('product.switch.availableHint')}
                  checked={form.availability === 'AVAILABLE'}
                  disabled={isBusy}
                  onChange={(next) =>
                    setForm((prev) => ({ ...prev, availability: next ? 'AVAILABLE' : 'SOLD_OUT' }))
                  }
                />
                <SwitchRow
                  label={t('menu.badge.featured')}
                  hint={t('product.switch.featuredHint')}
                  checked={form.featured}
                  disabled={isBusy}
                  onChange={(next) => setForm((prev) => ({ ...prev, featured: next }))}
                />
                <SwitchRow
                  label={t('product.allowNotes')}
                  hint={t('product.switch.notesHint')}
                  checked={form.allowCustomerNotes}
                  disabled={isBusy}
                  onChange={(next) => setForm((prev) => ({ ...prev, allowCustomerNotes: next }))}
                />
              </div>
            </FormSection>
          </Card>

          {/* 5. Add-ons: configured on the saved product, in this same page. */}
          <Card id="product-section-addons" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)] flex flex-col gap-6">
            {mode === 'edit' && productId ? <SaveModeNote kind="immediate" /> : null}
            {mode === 'edit' && productId ? (
              <ModifiersSection
                restaurantId={restaurantId}
                productId={productId}
                currencyCode={currencyCode}
                locales={locales}
                canManage={canManage}
                variants={variants ?? []}
                onGroupsChange={setModifierGroups}
              />
            ) : (
              <FormSection title={t('mod.title')}>
                <p className="text-sm text-muted-foreground">{t('product.modifiersCreateFirst')}</p>
              </FormSection>
            )}
          </Card>

          {/* 6. Suggestions: which dishes the Guest cart suggests with this product (saved on its own). */}
          <Card id="product-section-suggestions" className="scroll-mt-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)] flex flex-col gap-6">
            {mode === 'edit' && productId ? <SaveModeNote kind="own" /> : null}
            {mode === 'edit' && productId ? (
              <SuggestionsSection
                restaurantId={restaurantId}
                productId={productId}
                allProducts={sameMenuProducts}
                canManage={canManage}
                onDirtyChange={setSuggestionsDirty}
              />
            ) : (
              <FormSection title={t('suggestions.product.title')}>
                <p className="text-sm text-muted-foreground">{t('suggestions.product.createFirst')}</p>
              </FormSection>
            )}
          </Card>
        </div>

        {/* The preview stays in view while the form scrolls (desktop); below the form on small screens.
            Desktop geometry: it starts below the sticky header (0.5rem header offset + the measured header height + 0.75rem),
            is never taller than the space left (so a long preview scrolls inside itself instead of being cut off) and keeps
            9rem of scroll padding at the bottom so its last lines can always be scrolled clear of the floating Help / Guest
            Menu buttons (they occupy the bottom 8.5rem of the end corner). */}
        <aside
          className="min-w-0 xl:sticky xl:top-[calc(0.5rem+var(--product-header-h,9.5rem)+0.75rem)] xl:-mx-1 xl:max-h-[calc(100dvh-var(--product-header-h,9.5rem)-1.25rem-0.5rem)] xl:overflow-y-auto xl:px-1 xl:pb-36"
        >
          {!sizePriceUnknown ? <ProductPreview
            values={{
              name: previewName,
              description: previewDescription,
              basePrice: MONEY_DECIMAL_PATTERN.test(form.basePrice) ? form.basePrice : '0.00',
              discount: previewGuestDiscount,
              imageUrl: displayImageUrl,
              soldOut: form.availability === 'SOLD_OUT',
              featured: form.featured,
              active: form.status === 'ACTIVE',
            }}
            locale={previewLocale}
            usingFallback={activeLocale !== '__default__' && !secondaryHasName}
            currencyCode={currencyCode}
            modifierGroups={addonsPreview}
            variants={previewVariants}
            addonsAvailable={mode === 'edit'}
            view={previewView}
            onViewChange={setPreviewView}
          /> : null}
        </aside>
      </div>
      <MobileProductSave
        disabled={isBusy}
        label={isSubmitting || savePending
          ? t('common.saving')
          : mode === 'create'
            ? t('product.createContinue')
            : t('menu.form.saveChanges')}
      />
    </form>
  );
}

/**
 * Phase 6A-1: says how a part of the editor is saved, so nobody assumes the header "Save changes" covers a section that
 * saves on its own (or the reverse). Plain text, not a live region.
 */
function SaveModeNote({ kind }: { kind: 'header' | 'immediate' | 'own' }) {
  const { t } = useStaffI18n();
  return (
    <p
      data-save-mode={kind}
      className="inline-flex w-fit self-end rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground"
    >
      {t(`product.saveMode.${kind}` as const)}
    </p>
  );
}

/** A labelled on/off row: the switch is the control, the text says what it does. */
function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <Switch touch checked={checked} label={label} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/**
 * Create-mode Languages section (FT-1 correction 2, Section 1/4), mirroring
 * `MenuContextBar.MenuCreateLanguages`/`CategoryNavigation.CategoryCreateLanguages`
 * exactly: shows the same `[ English ] [ العربية ]` tabs as Edit for every
 * ACTIVE Restaurant locale, but keeps secondary-locale content in local
 * `secondaryDrafts` only -- no GET/PUT/DELETE happens until the parent's
 * `handleSubmit` PUTs each non-empty draft after the Product has actually
 * been created.
 */
function ProductCreateLanguages({
  form,
  setForm,
  isBusy,
  locales,
  secondaryDrafts,
  setSecondaryDrafts,
  activeLocale,
  onActiveLocaleChange,
  nameError,
}: {
  form: ProductFormState;
  setForm: (updater: (prev: ProductFormState) => ProductFormState) => void;
  isBusy: boolean;
  locales: RestaurantLocalesResponse | null;
  secondaryDrafts: SecondaryDrafts;
  setSecondaryDrafts: (updater: (prev: SecondaryDrafts) => SecondaryDrafts) => void;
  activeLocale: string;
  onActiveLocaleChange: (locale: string) => void;
  nameError?: string;
}) {
  const { t } = useStaffI18n();
  const defaultLocale = locales?.defaultLocale ?? null;
  const secondaryLocales = useMemo(
    () =>
      locales?.locales.filter((row) => !row.isDefault && row.isActive).map((row) => row.locale) ?? [],
    [locales],
  );

  const isDefaultTab = activeLocale === '__default__';
  const currentLocale = isDefaultTab ? defaultLocale : activeLocale;
  const dir = currentLocale ? localeDirection(currentLocale) : 'ltr';

  const tabOptions: LanguageTabOption[] = defaultLocale
    ? [
        { locale: '__default__', label: localeLabel(defaultLocale), stateLabel: t('menu.content.default') },
        ...secondaryLocales.map((locale) => ({
          locale,
          label: localeLabel(locale),
          stateLabel: secondaryDrafts[locale]?.name.trim() ? t('menu.content.draftEntered') : t('menu.content.notTranslated'),
        })),
      ]
    : [];

  function updateDraft(locale: string, patch: Partial<SecondaryDraft>) {
    setSecondaryDrafts((prev) => ({
      ...prev,
      [locale]: { ...(prev[locale] ?? { name: '', description: '' }), ...patch },
    }));
  }

  return (
    <FormSection title={t('menu.form.contentLanguages')}>
      <LanguageTabs options={tabOptions} activeLocale={activeLocale} onSelect={onActiveLocaleChange} />

      {isDefaultTab ? (
        <>
          <FormField label={t('menu.tr.name')} htmlFor="product-name" error={nameError}>
            <Input
              id="product-name"
              aria-invalid={!!nameError}
              aria-describedby={nameError ? 'product-name-error' : undefined}
              dir={dir}
              required
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              disabled={isBusy}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor="product-description">
            <Textarea
              id="product-description"
              dir={dir}
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              disabled={isBusy}
            />
          </FormField>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t('menu.form.optionalLanguage')}</p>
          <FormField label={t('menu.tr.name')} htmlFor={`product-create-name-${activeLocale}`}>
            <Input
              id={`product-create-name-${activeLocale}`}
              dir={dir}
              value={secondaryDrafts[activeLocale]?.name ?? ''}
              onChange={(event) => updateDraft(activeLocale, { name: event.target.value })}
              disabled={isBusy}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor={`product-create-description-${activeLocale}`}>
            <Textarea
              id={`product-create-description-${activeLocale}`}
              dir={dir}
              value={secondaryDrafts[activeLocale]?.description ?? ''}
              onChange={(event) => updateDraft(activeLocale, { description: event.target.value })}
              disabled={isBusy}
            />
          </FormField>
        </>
      )}
    </FormSection>
  );
}

/**
 * Edit-only Languages section (FT-1 correction, Section 3): only ever
 * rendered once the Product exists (`mode === 'edit'`), mirroring
 * `MenuContextBar.MenuTranslationSection`/`CategoryNavigation.CategoryTranslationSection`
 * exactly. Create shows the same tabs via `ProductCreateLanguages` above,
 * backed by local drafts instead of the translation hook.
 */
function ProductTranslationSection({
  locales,
  form,
  setForm,
  isBusy,
  translations,
  secondaryLocales,
  activeLocale,
  onActiveLocaleChange,
  nameError,
}: {
  locales: RestaurantLocalesResponse | null;
  form: ProductFormState;
  setForm: (updater: (prev: ProductFormState) => ProductFormState) => void;
  isBusy: boolean;
  /** The saved-translations editor state (owned by the Product Editor so the preview can read it). */
  translations: ReturnType<typeof useTranslationsEditor>;
  secondaryLocales: string[];
  activeLocale: string;
  onActiveLocaleChange: (locale: string) => void;
  nameError?: string;
}) {
  const { t } = useStaffI18n();
  const defaultLocale = locales?.defaultLocale ?? null;

  const isDefaultTab = activeLocale === '__default__';
  const currentLocale = isDefaultTab ? defaultLocale : activeLocale;
  const dir = currentLocale ? localeDirection(currentLocale) : 'ltr';

  const tabOptions: LanguageTabOption[] = defaultLocale
    ? [
        { locale: '__default__', label: localeLabel(defaultLocale), stateLabel: t('menu.content.default') },
        ...secondaryLocales.map((locale) => ({
          locale,
          label: localeLabel(locale),
          stateLabel: translations.drafts[locale]?.exists ? t('menu.content.translated') : t('menu.content.notTranslated'),
        })),
      ]
    : [];

  return (
    <FormSection title={t('menu.form.contentLanguages')}>
      <LanguageTabs options={tabOptions} activeLocale={activeLocale} onSelect={onActiveLocaleChange} />
      <SaveModeNote kind={isDefaultTab ? 'header' : 'own'} />

      {isDefaultTab ? (
        <>
          <FormField label={t('menu.tr.name')} htmlFor="product-name" error={nameError}>
            <Input
              id="product-name"
              aria-invalid={!!nameError}
              aria-describedby={nameError ? 'product-name-error' : undefined}
              dir={dir}
              required
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              disabled={isBusy}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor="product-description">
            <Textarea
              id="product-description"
              dir={dir}
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              disabled={isBusy}
            />
          </FormField>
        </>
      ) : (
        <TranslationFields
          idPrefix="product-translation"
          locale={activeLocale}
          dir={dir}
          draft={translations.drafts[activeLocale]}
          onChange={(patch) => translations.updateDraft(activeLocale, patch)}
          onSave={() => void translations.save(activeLocale)}
          onRemove={() => void translations.removeTranslation(activeLocale)}
        />
      )}
    </FormSection>
  );
}

/**
 * The guest price preview inside the Pricing & discount section: the original
 * price crossed out, the discounted price prominently, and -- when this product
 * already has a saved discount -- its current state. Display only; the Backend
 * calculates every real price.
 */
function DiscountPreview({
  currencyCode,
  basePrice,
  type,
  value,
  savedDiscount,
}: {
  currencyCode: string;
  basePrice: string;
  type: 'PERCENTAGE' | 'FIXED_AMOUNT';
  value: string;
  savedDiscount: Product['discount'];
}) {
  const { t } = useStaffI18n();
  const preview = previewDiscount(basePrice, type, value);
  const isActiveNow = savedDiscount?.state === 'ACTIVE';

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{t('product.discount.previewTitle')}</p>
        {savedDiscount ? (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              isActiveNow ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'
            }`}
          >
            {t(`product.discount.state.${savedDiscount.state}` as const)}
          </span>
        ) : null}
      </div>
      {preview ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="sr-only">{t('product.discount.original')}</span>
            <bdi dir="ltr" className="text-sm text-muted-foreground line-through">
              {basePrice} {currencyCode}
            </bdi>
            <span className="sr-only">{t('product.discount.discounted')}</span>
            <bdi dir="ltr" className="text-xl font-bold text-foreground">
              {preview.discountedPrice} {currencyCode}
            </bdi>
            {preview.percentLabel ? (
              <span className="rounded-md bg-primary px-1.5 py-0.5 text-xs font-bold text-primary-foreground">
                <bdi dir="ltr">-{preview.percentLabel}</bdi>
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('product.discount.saving', { amount: preview.unitDiscount, currency: currencyCode })}
          </p>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{t('product.discount.error.valueRequired')}</p>
      )}
      {savedDiscount && !isActiveNow ? (
        <p className="text-xs text-muted-foreground">{t('product.discount.previewInactive')}</p>
      ) : null}
      {savedDiscount?.discountedPrice ? (
        <p className="text-xs font-medium text-foreground">
          {t('product.discount.currentPrice', {
            price: savedDiscount.discountedPrice,
            currency: currencyCode,
          })}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">{t('product.discount.previewNote')}</p>
    </div>
  );
}
