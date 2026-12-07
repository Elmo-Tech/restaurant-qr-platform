'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import * as menuApi from '../../../../../lib/menu/api';
import type {
  Category,
  CategoryStatus,
  Menu,
} from '../../../../../lib/menu/types';
import type { RestaurantLocalesResponse } from '../../../../../lib/settings/types';
import { localeDirection, localeLabel } from '../../../../../lib/settings/locale-labels';
import { useTranslationsEditor } from '../../../../../lib/menu/use-translations-editor';
import { ApiError } from '../../../../../lib/api/errors';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';
import { SectionCard } from '../../../../../components/ui/SectionCard';
import { EmptyState } from '../../../../../components/ui/EmptyState';
import { Dialog } from '../../../../../components/ui/Dialog';
import { FormField } from '../../../../../components/ui/FormField';
import { FormSection } from '../../../../../components/ui/FormSection';
import { Input } from '../../../../../components/ui/Input';
import { Select } from '../../../../../components/ui/Select';
import { Textarea } from '../../../../../components/ui/Textarea';
import { LoadingState } from '../../../../../components/ui/LoadingState';
import { IconImage, IconPencil, IconPlus } from '../../../../../components/staff/icons';
import { LanguageTabs, type LanguageTabOption } from '../../../../../components/menu/LanguageTabs';
import { DragGrip, MoveArrows, useDragReorder } from '../../../../../components/menu/reorder';
import type { ReorderPhase } from '../../../../../lib/menu/reorder-coordinator';
import { TranslationFields } from '../../../../../components/menu/TranslationFields';
import { ImageField } from '../../../../../components/menu/ImageField';
import { useImageSuggestions, type ImageSuggestionsState } from '../../../../../lib/menu/use-image-suggestions';
import { assignFoodImage } from '../../../../../lib/menu/food-image-api';
import {
  isUnresolvedFor,
  preflightUnresolvedAssignment,
  reconcileImageAssignment,
  unresolvedAfter,
  type UnresolvedAssignment,
} from '../../../../../lib/menu/image-assign-recovery';
import { resolveAssetUrl } from '../../../../../lib/media/asset-url';
import { ALL_PRODUCTS } from '../../../../../lib/menu/all-products';
import { validateImageFile } from '../../../../../lib/menu/image-validation';

const KEEP_CURRENT_MENU = '__keep_current_menu__';

interface CategoryNavigationProps {
  restaurantId: string;
  menuId: string | null;
  menus: Menu[];
  categories: Category[] | null;
  error: string | null;
  /** Restaurant Languages (FT-1, Section 4) -- sole authority for which secondary-locale tabs render. */
  locales: RestaurantLocalesResponse | null;
  selectedCategoryId: string | null;
  onSelectCategory: (categoryId: string) => void;
  onRetry: () => void;
  canManage: boolean;
  onCreated: (category: Category) => void;
  onUpdated: (category: Category) => void;
  onMoved: (category: Category) => void;
  onCategoryNotFound: () => void;
  onMenuNotFound: () => void;
  /** Product count per Category id; `null` until loaded (counts are then simply not shown). */
  productCounts: Record<string, number> | null;
  /** Drag-and-drop / arrow ordering: gets the full new order of this Menu's Categories. */
  onReorder: (categoryIds: string[]) => void;
  /** Phase 6A-7: what this list is doing about its order (saving it, reloading it, or unable to reload it) -- every phase locks the controls. */
  reorderPhase?: ReorderPhase | null;
  /** Incremented by the Products empty state to open this component's existing Create Category dialog. */
  createRequest?: number;
}

interface CategoryFormState {
  name: string;
  description: string;
  status: CategoryStatus;
  displayOrder: string;
  targetMenuId: string;
}

const EMPTY_FORM: CategoryFormState = {
  name: '',
  description: '',
  status: 'ACTIVE',
  displayOrder: '0',
  targetMenuId: KEEP_CURRENT_MENU,
};

function toFormState(category: Category): CategoryFormState {
  return {
    name: category.translation.name,
    description: category.translation.description ?? '',
    status: category.status,
    displayOrder: String(category.displayOrder),
    targetMenuId: KEEP_CURRENT_MENU,
  };
}

/** FT-2 correction, Section 2: a compact ~36px thumbnail in the Category nav itself -- reuses the existing `resolveAssetUrl` helper and the same clean placeholder icon as `ProductList`'s thumbnail, no larger redesign. */
function CategoryThumbnail({ imageAssetPath }: { imageAssetPath: string | null }) {
  const imageUrl = resolveAssetUrl(imageAssetPath);
  if (imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a Staff-uploaded asset from a runtime-configured API origin, not a Next.js-optimizable static/local image.
      <img
        src={imageUrl}
        alt=""
        className="h-9 w-9 flex-shrink-0 rounded-md border border-border object-cover"
      />
    );
  }
  return (
    <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <IconImage className="h-4 w-4" />
    </span>
  );
}

/** One in-progress, not-yet-saved secondary-locale translation typed while creating (FT-1 correction 2, Section 3). */
interface SecondaryDraft {
  name: string;
  description: string;
}
type SecondaryDrafts = Record<string, SecondaryDraft>;

/**
 * UX-3, Section 7: Categories become the navigation rail for the selected
 * Menu -- a vertical list on desktop, a horizontally scrollable row of
 * chips on mobile, using the same underlying markup with responsive flex
 * classes. Category selection still goes exclusively through the
 * caller-supplied `onSelectCategory` (`MenuWorkspace`'s race-safe
 * `selectCategory`).
 *
 * UX-4: Create/Edit Category moved from an inline form beneath the rail
 * into the shared `Dialog` (originally a right-side Drawer; replaced with
 * a centered Dialog per the Product Owner's presentation correction --
 * Section 2/9/10). All mutation logic (Create/Edit submit, including
 * Move-to-Menu) is unchanged from UX-3 -- only the surrounding
 * presentation and identity-safety around the editor changed. This
 * component is remounted whenever the selected Menu changes
 * (`MenuWorkspace`'s `key={"menu-"+selectedMenuId}`), which already resets
 * any open Dialog -- an Edit/Create form left open under the previous Menu
 * cannot survive underneath the new one.
 */
export function CategoryNavigation({
  restaurantId,
  menuId,
  menus,
  categories,
  error,
  locales,
  selectedCategoryId,
  onSelectCategory,
  onRetry,
  canManage,
  onCreated,
  onUpdated,
  onMoved,
  onCategoryNotFound,
  onMenuNotFound,
  productCounts,
  onReorder,
  reorderPhase = null,
  createRequest,
}: CategoryNavigationProps) {
  const { t } = useStaffI18n();
  // Touch / small screens: ordering is an explicit mode (arrows), because a row of
  // chips has no room for per-item controls. Desktop uses the drag grip directly.
  const [reorderMode, setReorderMode] = useState(false);
  const categoryIds = useMemo(() => (categories ?? []).map((category) => category.id), [categories]);
  const canReorder = canManage && categoryIds.length > 1;
  // Phase 6A-7: while the order is being saved the controls stay in place but do not accept a move.
  const reorder = useDragReorder({ ids: categoryIds, enabled: canReorder && reorderPhase === null, onReorder });
  const [mode, setMode] = useState<'idle' | 'create' | 'edit'>('idle');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CategoryFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [secondaryDrafts, setSecondaryDrafts] = useState<SecondaryDrafts>({});
  const [pendingImageFile, setPendingImageFile] = useState<File | null>(null);
  const [editingImageAssetPath, setEditingImageAssetPath] = useState<string | null>(null);
  const [imageUploadBusy, setImageUploadBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const lastCreateRequestRef = useRef(createRequest);
  // Phase 6A-8: the Category fields an edit already saved while its chosen image could not be applied (see handleSubmit).
  const savedFieldsRef = useRef<{ id: string; category: Category; form: CategoryFormState } | null>(null);
  // Phase 6A-8: an assignment whose outcome could not be read; the next Save reads before it sends anything.
  const unresolvedAssignRef = useRef<UnresolvedAssignment | null>(null);

  const secondaryLocales = useMemo(
    () => locales?.locales.filter((row) => !row.isDefault && row.isActive).map((row) => row.locale) ?? [],
    [locales],
  );
  const categoryTranslations = useTranslationsEditor({
    restaurantId,
    entityId: mode === 'edit' ? editingId : null,
    locales: secondaryLocales,
    list: menuApi.getCategoryTranslations,
    put: menuApi.putCategoryTranslation,
    remove: menuApi.deleteCategoryTranslation,
  });
  const matchingNames = mode === 'create'
    ? Object.values(secondaryDrafts).map((draft) => draft.name)
    : Object.values(categoryTranslations.drafts).filter((draft) => draft.exists).map((draft) => draft.name);
  const suggestions = useImageSuggestions({
    restaurantId,
    scopeKey: mode + ':' + (editingId ?? ''),
    query: { kind: 'CATEGORY', names: [form.name, ...matchingNames].filter((name) => name.trim()) },
    enabled: canManage && mode !== 'idle' && (mode === 'create' || categoryTranslations.status === 'loaded'),
    onChoose: () => { setPendingImageFile(null); setImageError(null); },
  });

  const startCreate = useCallback(() => {
    savedFieldsRef.current = null;
    unresolvedAssignRef.current = null;
    suggestions.reset();
    setMode('create');
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setSecondaryDrafts({});
    setPendingImageFile(null);
    setEditingImageAssetPath(null);
    setImageError(null);
  }, [suggestions]);

  useEffect(() => {
    if (createRequest === lastCreateRequestRef.current) return;
    lastCreateRequestRef.current = createRequest;
    if (!createRequest || !canManage || !menuId) return;
    // Match the existing Dialog-open focus scheduling without creating a second Category mutation path.
    queueMicrotask(startCreate);
  }, [canManage, createRequest, menuId, startCreate]);

  function startEdit(category: Category) {
    savedFieldsRef.current = null;
    unresolvedAssignRef.current = null;
    suggestions.reset();
    setMode('edit');
    setEditingId(category.id);
    setForm(toFormState(category));
    setFormError(null);
    setPendingImageFile(null);
    setEditingImageAssetPath(category.imageAssetPath);
    setImageError(null);
  }

  function cancelForm() {
    savedFieldsRef.current = null;
    unresolvedAssignRef.current = null;
    suggestions.reset();
    setMode('idle');
    setEditingId(null);
    setFormError(null);
    setImageError(null);
  }

  // FT-2, Section 16: a local object-URL preview only ever exists for a
  // `pendingImageFile` (Create mode, before the Category exists). Computed
  // with `useMemo` rather than effect+state (same reasoning as
  // `ProductEditor`'s identical pattern) -- the effect below only revokes,
  // never calls setState.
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
      // No Category exists yet -- keep the file locally; `handleSubmit`
      // uploads it right after Create succeeds (Section 15).
      setPendingImageFile(file);
      return;
    }
    if (editingId) {
      void uploadImageNow(editingId, file);
    }
  }

  async function uploadImageNow(categoryId: string, file: File) {
    setImageUploadBusy(true);
    setImageError(null);
    try {
      const result = await menuApi.uploadCategoryImage(restaurantId, categoryId, file);
      setEditingImageAssetPath(result.imageAssetPath);
      // FT-2 code review blocker: the Dialog's own `editingImageAssetPath`
      // is only local preview state -- the Menu Management nav renders
      // `category.imageAssetPath` straight from the parent's `categories`
      // list, which never otherwise learns about a replace-image done
      // entirely inside this Dialog. Reuse the existing `onUpdated` callback
      // (already wired to `MenuWorkspace`'s narrow `loadCategories` refetch)
      // so the thumbnail updates immediately, with no page refresh.
      const original = categories?.find((category) => category.id === categoryId);
      if (original) {
        onUpdated({ ...original, imageAssetPath: result.imageAssetPath });
      }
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
      setPendingImageFile(null);
      return;
    }
    if (!editingId) return;
    setImageUploadBusy(true);
    setImageError(null);
    try {
      await menuApi.removeCategoryImage(restaurantId, editingId);
      setEditingImageAssetPath(null);
      // Same reasoning as `uploadImageNow` above -- the nav thumbnail must
      // fall back to the placeholder immediately, not only after some
      // unrelated later refetch.
      const original = categories?.find((category) => category.id === editingId);
      if (original) {
        onUpdated({ ...original, imageAssetPath: null });
      }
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

  /**
   * UX-4, Section 12/22: the Category being edited is pinned to
   * `editingId` when the Dialog opens and never re-derived from
   * `selectedCategoryId`. The backdrop already blocks the User from
   * switching Category (or Menu, which would remount this whole
   * component) while the Dialog is open; this effect only guards the
   * remaining edge case where the edited Category disappears from a
   * refreshed `categories` list out from under an open Dialog, closing
   * it safely rather than risking a submit against a stale target. This
   * never changes `selectCategory` or any request-generation guard in
   * `MenuWorkspace`.
   */
  useEffect(() => {
    // `queueMicrotask` here is purely to satisfy eslint-plugin-react-hooks'
    // `set-state-in-effect` rule (same established pattern as
    // MenuWorkspace's own mount effect) -- it has nothing to do with the
    // safety guarantee itself, which is simply "close the Dialog once the
    // Category it is editing is no longer in the loaded list."
    if (mode === 'edit' && editingId && categories && !categories.some((category) => category.id === editingId)) {
      queueMicrotask(() => {
        cancelForm();
      });
    }
  }, [categories, mode, editingId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || imageUploadBusy || !menuId) return;
    if (suggestions.stale) { setImageError(t('menu.image.selectionStale')); return; }

    const displayOrder = Number(form.displayOrder);
    if (!Number.isInteger(displayOrder) || displayOrder < 0) {
      setFormError(t('menu.form.displayOrderInvalid'));
      return;
    }

    setIsSubmitting(true);
    setFormError(null);
    try {
      if (mode === 'create') {
        const created = await menuApi.createCategory(restaurantId, {
          menuId,
          name: form.name,
          description: form.description.trim() === '' ? null : form.description,
          status: form.status,
          displayOrder,
        });

        // Secondary-locale translations are only created once the Category
        // itself exists (FT-1 correction 2, Section 3): PUT each entered
        // draft now, using the Category id the create call just returned.
        // A blank draft is skipped entirely -- never PUT an empty
        // translation (Section 5).
        const translationFailures: string[] = [];
        for (const [locale, draft] of Object.entries(secondaryDrafts)) {
          if (draft.name.trim() === '') continue;
          try {
            await menuApi.putCategoryTranslation(restaurantId, created.id, locale, {
              name: draft.name.trim(),
              description: draft.description.trim() === '' ? null : draft.description.trim(),
            });
          } catch (translationError) {
            if (isUnauthenticatedError(translationError)) {
              redirectToLogin();
              return;
            }
            translationFailures.push(localeLabel(locale));
          }
        }

        // The selected image (if any) is only uploaded once the Category
        // exists, exactly like a secondary translation (FT-2, Section 15).
        let uploadedImageAssetPath: string | null = null;
        let imageUploadFailed = false;
        if (pendingImageFile || suggestions.pending) {
          try {
            if (pendingImageFile) {
              const imageResult = await menuApi.uploadCategoryImage(restaurantId, created.id, pendingImageFile);
              uploadedImageAssetPath = imageResult.imageAssetPath;
            } else if (suggestions.pending) {
              if (translationFailures.length) {
                imageUploadFailed = true;
              } else {
                const image = await assignFoodImage(restaurantId, 'CATEGORY', created.id, suggestions.pending, null);
                uploadedImageAssetPath = image.assetPath;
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

        suggestions.reset();
        onCreated({ ...created, imageAssetPath: uploadedImageAssetPath });

        if (translationFailures.length > 0 || imageUploadFailed) {
          // The Category itself was created successfully -- never
          // duplicate-create it on retry (Section 5). Drop into Edit mode
          // for the Category that now exists so the User can retry the
          // failed translation(s)/image through their normal independent
          // Save/Upload flows.
          const failures: string[] = [];
          if (translationFailures.length > 0) {
            failures.push(t('menu.categories.failTranslation', { languages: translationFailures.join(', ') }));
          }
          if (imageUploadFailed) {
            failures.push(t('menu.categories.failImage'));
          }
          setMode('edit');
          setEditingId(created.id);
          setForm(toFormState(created));
          setEditingImageAssetPath(uploadedImageAssetPath);
          setPendingImageFile(null);
          setFormError(
            t('menu.categories.createdPartial', { problems: failures.join(t('menu.form.and')) }),
          );
          return;
        }

        setMode('idle');
        setEditingId(null);
      } else if (mode === 'edit' && editingId) {
        const isMoving = form.targetMenuId !== KEEP_CURRENT_MENU;
        // Phase 6A-8: a retry after a failed image assignment sends only the image -- the fields that were already
        // saved are not written a second time (the form is still exactly what that successful write carried).
        const retained = savedFieldsRef.current;
        const fieldsAlreadySaved = retained !== null && retained.id === editingId && !isMoving &&
          JSON.stringify(retained.form) === JSON.stringify(form);
        const updated = fieldsAlreadySaved
          ? retained.category
          : await menuApi.updateCategory(restaurantId, editingId, {
              ...(isMoving ? { menuId: form.targetMenuId } : {}),
              name: form.name,
              description: form.description.trim() === '' ? null : form.description,
              status: form.status,
              displayOrder,
            });
        savedFieldsRef.current = null;
        let finalCategory = updated;
        if (suggestions.pending) {
          const chosen = suggestions.pending;
          const readServerAssetPath = async () => {
            const rows = await menuApi.listCategories(restaurantId);
            const row = rows.find((candidate) => candidate.id === editingId);
            if (!row) throw new Error('category not in the answer');
            return row.imageAssetPath;
          };
          // The saved fields stand; the chosen image stays selected so Save can retry exactly that (and nothing else).
          const keepChoice = (serverPath: string | null, imageMessage: string, formMessage: string) => {
            const saved = { ...updated, imageAssetPath: serverPath };
            setEditingImageAssetPath(serverPath);
            setForm(toFormState(updated));
            setImageError(imageMessage);
            setFormError(formMessage);
            // Moving is already committed; follow the existing moved-category flow (the dialog closes with the move).
            if (isMoving) {
              unresolvedAssignRef.current = null;
              suggestions.reset();
              setMode('idle');
              setEditingId(null);
              onMoved(saved);
            } else {
              savedFieldsRef.current = { id: editingId, category: updated, form: toFormState(updated) };
              onUpdated(saved);
            }
          };

          let expectedAssetPath = editingImageAssetPath;
          let assignmentSettled = false;
          // Phase 6A-8 (stabilization): an earlier attempt of this same choice whose outcome could not be read is
          // resolved by an authoritative read BEFORE any assignment is sent -- it may already be applied.
          const unresolved = unresolvedAssignRef.current;
          if (isUnresolvedFor(unresolved, editingId, chosen.assetPath)) {
            const check = await preflightUnresolvedAssignment({ unresolved, readServerAssetPath });
            if (check.outcome === 'applied') {
              unresolvedAssignRef.current = null;
              finalCategory = { ...updated, imageAssetPath: check.assetPath };
              assignmentSettled = true;
            } else if (check.outcome === 'unreadable') {
              // Still unknown: the choice and the unresolved state are kept; nothing is written.
              keepChoice(editingImageAssetPath, t('menu.image.uncertain'), t('menu.image.uncertain'));
              return;
            } else if (check.outcome === 'conflict') {
              // A different image is confirmed. Its path becomes the precondition of the next, deliberate Save.
              unresolvedAssignRef.current = null;
              keepChoice(check.serverAssetPath, t('menu.image.conflict'), t('menu.image.conflict'));
              return;
            } else {
              unresolvedAssignRef.current = null;
              expectedAssetPath = check.expectedAssetPath;
            }
          } else {
            unresolvedAssignRef.current = null; // another target or another choice: the old state does not apply
          }

          if (!assignmentSettled) {
            try {
              const image = await assignFoodImage(restaurantId, 'CATEGORY', editingId, chosen, expectedAssetPath);
              finalCategory = { ...updated, imageAssetPath: image.assetPath };
            } catch (error) {
              if (isUnauthenticatedError(error)) { redirectToLogin(); return; }
              const recovery = await reconcileImageAssignment({
                failure: error,
                chosenAssetPath: chosen.assetPath,
                readServerAssetPath,
              });
              unresolvedAssignRef.current = unresolvedAfter(recovery, {
                targetId: editingId, chosenAssetPath: chosen.assetPath, expectedAssetPath,
              });
              if (recovery.outcome === 'applied') {
                // The write did commit; only its answer was lost. Nothing to repeat.
                finalCategory = { ...updated, imageAssetPath: recovery.assetPath };
              } else {
                keepChoice(
                  recovery.serverAssetPath === undefined ? updated.imageAssetPath : recovery.serverAssetPath,
                  recovery.uncertain ? t('menu.image.uncertain') : describeError(error),
                  t(recovery.uncertain ? 'menu.image.uncertain' : 'menu.image.savedWithoutSuggested'),
                );
                return;
              }
            }
          }
        } else {
          unresolvedAssignRef.current = null;
        }
        suggestions.reset();
        setMode('idle');
        setEditingId(null);
        if (isMoving) {
          onMoved(finalCategory);
        } else {
          onUpdated(finalCategory);
        }
      }
    } catch (submitError) {
      if (isUnauthenticatedError(submitError)) {
        redirectToLogin();
        return;
      }
      if (submitError instanceof ApiError) {
        if (submitError.code === 'CATEGORY_NOT_FOUND') {
          onCategoryNotFound();
          setMode('idle');
          setEditingId(null);
          return;
        }
        if (submitError.code === 'MENU_NOT_FOUND') {
          onMenuNotFound();
          setMode('idle');
          setEditingId(null);
          return;
        }
      }
      setFormError(describeError(submitError));
    } finally {
      setIsSubmitting(false);
    }
  }

  const moveTargets = menus.filter((menu) => menu.id !== menuId);
  const currentMenuName = menus.find((menu) => menu.id === menuId)?.translation.name ?? '';

  const dialog = (
    <Dialog
      open={mode !== 'idle'}
      title={mode === 'create' ? t('menu.categories.create') : t('menu.categories.edit')}
      subtitle={currentMenuName || undefined}
      isSubmitting={isSubmitting || imageUploadBusy}
      submitLabel={
        isSubmitting
          ? t('common.saving')
          : mode === 'create'
            ? t('menu.categories.create')
            : t('menu.form.saveChanges')
      }
      onSubmit={handleSubmit}
      onClose={cancelForm}
      initialFocusRef={nameRef}
    >
      <CategoryFormFields
        mode={mode === 'idle' ? 'create' : mode}
        form={form}
        setForm={setForm}
        formError={formError}
        isSubmitting={isSubmitting}
        currentMenuName={currentMenuName}
        moveTargets={moveTargets}
        nameRef={nameRef}
        entityId={mode === 'edit' ? editingId : null}
        locales={locales}
        translations={categoryTranslations}
        suggestions={suggestions}
        hasSavedImage={editingImageAssetPath !== null}
        secondaryDrafts={secondaryDrafts}
        setSecondaryDrafts={setSecondaryDrafts}
        imageUrl={
          pendingImagePreviewUrl ?? resolveAssetUrl(suggestions.pending?.assetPath ?? editingImageAssetPath)
        }
        hasRemovableImage={Boolean(suggestions.pending || suggestions.stale) || (mode === 'create' ? pendingImageFile !== null : editingImageAssetPath !== null)}
        onSelectImageFile={handleSelectImageFile}
        onRemoveImage={() => void handleRemoveImage()}
        imageBusy={imageUploadBusy}
        imageError={imageError}
      />
    </Dialog>
  );

  return (
    <SectionCard
      className="min-w-0 xl:h-fit"
      bodyClassName="flex flex-col gap-3"
      title={t('menu.categories.title')}
      actions={
        canManage && menuId ? (
          <>
            {canReorder ? (
              <Button
                type="button"
                variant={reorderMode ? 'primary' : 'secondary'}
                size="sm"
                className="xl:hidden"
                onClick={() => setReorderMode((value) => !value)}
              >
                {reorderMode ? t('menu.reorder.done') : t('menu.reorder.start')}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" size="sm" onClick={startCreate}>
              <IconPlus className="h-3.5 w-3.5" /> {t('menu.categories.add')}
            </Button>
          </>
        ) : undefined
      }
    >
      {!menuId ? (
        <EmptyState compact title={t('menu.categories.selectMenu')} />
      ) : (
        <>
          {error ? (
            <Alert variant="error">
              <div className="flex items-center justify-between gap-4">
                <span>{error}</span>
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  {t('common.retry')}
                </Button>
              </div>
            </Alert>
          ) : null}

          {categories === null && !error ? <LoadingState label={t('menu.categories.loading')} /> : null}

          {categories !== null && categories.length === 0 ? (
            <EmptyState
              compact
              icon={<IconImage />}
              title={t('menu.categories.emptyTitle')}
              description={canManage ? t('menu.categories.emptyHint') : t('menu.categories.emptyHintReadOnly')}
              action={
                canManage ? (
                  <Button variant="secondary" size="sm" onClick={startCreate}>
                    <IconPlus className="h-3.5 w-3.5" /> {t('menu.categories.add')}
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          {/* Phase 6A-7: the order of this Menu's Categories is being saved, or reloaded after a failed save. */}
          {reorderPhase === 'saving' || reorderPhase === 'recovering' ? (
            <p
              data-testid={reorderPhase === 'saving' ? 'reorder-saving' : 'reorder-recovering'}
              className="text-xs text-muted-foreground"
              role="status"
            >
              {t(reorderPhase === 'saving' ? 'menu.reorder.saving' : 'menu.reorder.recovering')}
            </p>
          ) : null}

          {categories !== null && categories.length > 0 ? (
            <ul
              className={`flex gap-2 pb-1 xl:flex-col xl:gap-1 xl:overflow-visible xl:pb-0 ${
                reorderMode ? 'flex-col' : 'overflow-x-auto'
              }`}
            >
              <li className="shrink-0 xl:shrink">
                <div
                  className={`relative flex items-center gap-1 rounded-md border px-1 transition-colors xl:px-1.5 ${
                    selectedCategoryId === ALL_PRODUCTS
                      ? 'border-primary/30 bg-accent'
                      : 'border-border bg-card hover:bg-muted xl:border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectCategory(ALL_PRODUCTS)}
                    aria-current={selectedCategoryId === ALL_PRODUCTS ? 'true' : undefined}
                    className={`flex items-center justify-between gap-3 whitespace-nowrap rounded-md py-2 ps-2 pe-1 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring xl:w-full ${
                      selectedCategoryId === ALL_PRODUCTS
                        ? 'font-semibold text-primary'
                        : 'text-secondary-foreground'
                    }`}
                  >
                    <span dir="auto" className="truncate">
                      {t('menu.products.all')}
                    </span>
                    {productCounts ? (
                      <span
                        className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${
                          selectedCategoryId === ALL_PRODUCTS
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {categories.reduce((sum, category) => sum + (productCounts[category.id] ?? 0), 0)}
                      </span>
                    ) : null}
                  </button>
                </div>
              </li>
              {categories.map((category, index) => {
                const isSelected = category.id === selectedCategoryId;
                const count = productCounts ? (productCounts[category.id] ?? 0) : null;
                const isDragging = reorder.draggingId === category.id;
                const isOver = reorder.overId === category.id;
                return (
                  <li
                    key={category.id}
                    data-reorder-row
                    {...reorder.rowProps(category.id)}
                    className={`shrink-0 xl:shrink ${isDragging ? 'opacity-50' : ''}`}
                  >
                    <div
                      className={`group relative flex items-center gap-1 rounded-md border px-1 transition-colors xl:px-1.5 ${
                        isSelected
                          ? 'border-primary/30 bg-accent'
                          : 'border-border bg-card hover:bg-muted xl:border-transparent'
                      } ${isOver ? 'outline outline-2 -outline-offset-2 outline-primary' : ''}`}
                    >
                      {canReorder ? (
                        <DragGrip
                          name={category.translation.name}
                          handleProps={reorder.handleProps(category.id)}
                          className="hidden xl:inline-flex"
                        />
                      ) : null}
                      {isSelected ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1.5 start-0 hidden w-[3px] rounded-full bg-primary xl:block"
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => onSelectCategory(category.id)}
                        aria-current={isSelected ? 'true' : undefined}
                        className={`flex items-center justify-between gap-3 whitespace-nowrap rounded-md py-1.5 ps-1.5 pe-1 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring xl:w-full xl:whitespace-normal ${
                          isSelected ? 'font-semibold text-primary' : 'text-secondary-foreground'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <CategoryThumbnail imageAssetPath={category.imageAssetPath} />
                          <span dir="auto" className="truncate">
                            {category.translation.name}
                          </span>
                        </span>
                        <span className="flex flex-shrink-0 items-center gap-1.5">
                          {category.status === 'INACTIVE' ? (
                            <span className="text-xs text-muted-foreground">{t('common.inactive')}</span>
                          ) : null}
                          {count !== null ? (
                            <span
                              title={t('menu.categories.productCount', { count })}
                              className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold ${
                                isSelected
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted text-muted-foreground'
                              }`}
                            >
                              {count}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      {reorderMode && canReorder ? (
                        <MoveArrows
                          name={category.translation.name}
                          index={index}
                          count={categoryIds.length}
                          onMove={(delta) => reorder.moveBy(category.id, delta)}
                          disabled={reorderPhase !== null}
                          className="xl:hidden"
                        />
                      ) : null}
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => startEdit(category)}
                          aria-label={t('menu.products.editAria', { name: category.translation.name })}
                          className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-card hover:text-primary focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring xl:opacity-0 xl:group-hover:opacity-100"
                        >
                          <IconPencil className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      )}

      {dialog}
    </SectionCard>
  );
}

/**
 * Category Dialog form fields (UX-4, Section 9/10/14/15/16/17): the exact
 * same Backend contract as before (`name`, `description`, `status`,
 * `displayOrder`, and on Edit `menuId` for the existing Move feature).
 * On Create, Menu is shown as read-only context (Section 9 -- "Do not
 * provide a raw UUID field"); on Edit, it is a real Select built only from
 * the Restaurant's already-loaded Menu list (Section 10/11), identical to
 * the previous inline form's Move-to-Menu control.
 */
function CategoryFormFields({
  mode,
  form,
  setForm,
  formError,
  isSubmitting,
  currentMenuName,
  moveTargets,
  nameRef,
  entityId,
  locales,
  translations,
  suggestions,
  hasSavedImage,
  secondaryDrafts,
  setSecondaryDrafts,
  imageUrl,
  hasRemovableImage,
  onSelectImageFile,
  onRemoveImage,
  imageBusy,
  imageError,
}: {
  mode: 'create' | 'edit';
  form: CategoryFormState;
  setForm: Dispatch<SetStateAction<CategoryFormState>>;
  formError: string | null;
  isSubmitting: boolean;
  currentMenuName: string;
  moveTargets: Menu[];
  nameRef: RefObject<HTMLInputElement | null>;
  entityId: string | null;
  locales: RestaurantLocalesResponse | null;
  translations: ReturnType<typeof useTranslationsEditor>;
  suggestions: ImageSuggestionsState;
  hasSavedImage: boolean;
  secondaryDrafts: SecondaryDrafts;
  setSecondaryDrafts: Dispatch<SetStateAction<SecondaryDrafts>>;
  imageUrl: string | null;
  hasRemovableImage: boolean;
  onSelectImageFile: (file: File) => void;
  onRemoveImage: () => void;
  imageBusy: boolean;
  imageError: string | null;
}) {
  const { t } = useStaffI18n();
  return (
    <div className="flex flex-col gap-6">
      {formError ? <Alert variant="error">{formError}</Alert> : null}

      <FormSection title={t('menu.form.image')}>
        <ImageField
          idPrefix="category"
          imageUrl={imageUrl}
          onSelectFile={onSelectImageFile}
          onRemove={hasRemovableImage ? onRemoveImage : undefined}
          isBusy={imageBusy || isSubmitting}
          error={imageError}
          suggestions={suggestions}
          hasSavedImage={hasSavedImage}
          selectLabel={imageUrl ? t('menu.form.replaceImage') : t('menu.form.chooseImage')}
          helperText={
            mode === 'create'
              ? t('menu.categories.imageHintCreate')
              : t('menu.form.imageHint')
          }
        />
      </FormSection>

      <FormSection title={t('menu.form.general')}>
        <FormField label={t('menu.form.status')} htmlFor="category-status">
          <Select
            id="category-status"
            value={form.status}
            onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value as CategoryStatus }))}
            disabled={isSubmitting}
          >
            <option value="ACTIVE">{t('common.active')}</option>
            <option value="INACTIVE">{t('common.inactive')}</option>
          </Select>
          {form.status === 'INACTIVE' ? (
            <p className="mt-1 text-xs text-muted-foreground">{t('menu.form.inactiveHint')}</p>
          ) : null}
        </FormField>
      </FormSection>

      {entityId === null ? (
        <CategoryCreateLanguages
          form={form}
          setForm={setForm}
          isSubmitting={isSubmitting}
          locales={locales}
          nameRef={nameRef}
          secondaryDrafts={secondaryDrafts}
          setSecondaryDrafts={setSecondaryDrafts}
        />
      ) : (
        <CategoryTranslationSection
          translations={translations}
          locales={locales}
          form={form}
          setForm={setForm}
          isSubmitting={isSubmitting}
          nameRef={nameRef}
        />
      )}

      <FormSection title={t('menu.form.organization')}>
        {mode === 'edit' && moveTargets.length > 0 ? (
          <FormField label={t('menu.menus.label')} htmlFor="category-move">
            <Select
              id="category-move"
              value={form.targetMenuId}
              onChange={(event) => setForm((prev) => ({ ...prev, targetMenuId: event.target.value }))}
              disabled={isSubmitting}
            >
              <option value={KEEP_CURRENT_MENU}>
                {t('menu.categories.currentMenu', { name: currentMenuName })}
              </option>
              {moveTargets.map((menu) => (
                <option key={menu.id} value={menu.id}>
                  {menu.translation.name}
                </option>
              ))}
            </Select>
          </FormField>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-secondary-foreground">{t('menu.menus.label')}</span>
            <p className="rounded-md border border-border bg-muted px-3 py-2 text-sm text-secondary-foreground">
              {currentMenuName}
            </p>
          </div>
        )}
      </FormSection>

      <FormSection title={t('menu.form.advanced')}>
        <FormField label={t('menu.form.displayOrder')} htmlFor="category-displayOrder">
          <Input
            id="category-displayOrder"
            type="number"
            min={0}
            step={1}
            required
            value={form.displayOrder}
            onChange={(event) => setForm((prev) => ({ ...prev, displayOrder: event.target.value }))}
            disabled={isSubmitting}
          />
        </FormField>
      </FormSection>
    </div>
  );
}

/**
 * Create-mode Languages section (FT-1 correction 2, Section 1/3), mirroring
 * `MenuContextBar.MenuCreateLanguages` exactly: shows the same
 * `[ English ] [ العربية ]` tabs as Edit for every ACTIVE Restaurant
 * locale, but keeps secondary-locale content in local `secondaryDrafts`
 * only -- no GET/PUT/DELETE happens until the parent's `handleSubmit` PUTs
 * each non-empty draft after the Category has actually been created.
 */
function CategoryCreateLanguages({
  form,
  setForm,
  isSubmitting,
  locales,
  nameRef,
  secondaryDrafts,
  setSecondaryDrafts,
}: {
  form: CategoryFormState;
  setForm: Dispatch<SetStateAction<CategoryFormState>>;
  isSubmitting: boolean;
  locales: RestaurantLocalesResponse | null;
  nameRef: RefObject<HTMLInputElement | null>;
  secondaryDrafts: SecondaryDrafts;
  setSecondaryDrafts: Dispatch<SetStateAction<SecondaryDrafts>>;
}) {
  const { t } = useStaffI18n();
  const defaultLocale = locales?.defaultLocale ?? null;
  const secondaryLocales = useMemo(
    () =>
      locales?.locales.filter((row) => !row.isDefault && row.isActive).map((row) => row.locale) ?? [],
    [locales],
  );

  const [activeLocale, setActiveLocale] = useState<string>('__default__');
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
      <LanguageTabs options={tabOptions} activeLocale={activeLocale} onSelect={setActiveLocale} />

      {isDefaultTab ? (
        <>
          <FormField label={t('menu.tr.name')} htmlFor="category-name">
            <Input
              id="category-name"
              ref={nameRef}
              dir={dir}
              required
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              disabled={isSubmitting}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor="category-description">
            <Textarea
              id="category-description"
              dir={dir}
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              disabled={isSubmitting}
            />
          </FormField>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t('menu.form.optionalLanguage')}</p>
          <FormField label={t('menu.tr.name')} htmlFor={`category-create-name-${activeLocale}`}>
            <Input
              id={`category-create-name-${activeLocale}`}
              dir={dir}
              value={secondaryDrafts[activeLocale]?.name ?? ''}
              onChange={(event) => updateDraft(activeLocale, { name: event.target.value })}
              disabled={isSubmitting}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor={`category-create-description-${activeLocale}`}>
            <Textarea
              id={`category-create-description-${activeLocale}`}
              dir={dir}
              value={secondaryDrafts[activeLocale]?.description ?? ''}
              onChange={(event) => updateDraft(activeLocale, { description: event.target.value })}
              disabled={isSubmitting}
            />
          </FormField>
        </>
      )}
    </FormSection>
  );
}

/**
 * Edit-only Languages section (FT-1 correction, Section 3): only ever
 * rendered once `entityId` is non-null, mirroring
 * `MenuContextBar.MenuTranslationSection` exactly. Create shows the same
 * tabs via `CategoryCreateLanguages` above, backed by local drafts instead
 * of the translation hook.
 */
function CategoryTranslationSection({
  translations,
  locales,
  form,
  setForm,
  isSubmitting,
  nameRef,
}: {
  translations: ReturnType<typeof useTranslationsEditor>;
  locales: RestaurantLocalesResponse | null;
  form: CategoryFormState;
  setForm: Dispatch<SetStateAction<CategoryFormState>>;
  isSubmitting: boolean;
  nameRef: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useStaffI18n();
  const defaultLocale = locales?.defaultLocale ?? null;
  // Memoized: see MenuContextBar's identical note -- an unstable array
  // identity here would make useTranslationsEditor re-fetch (and wipe
  // in-progress edits) on every keystroke in a translation field.
  const secondaryLocales = useMemo(
    () =>
      locales?.locales.filter((row) => !row.isDefault && row.isActive).map((row) => row.locale) ?? [],
    [locales],
  );

  const [activeLocale, setActiveLocale] = useState<string>('__default__');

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
      <LanguageTabs options={tabOptions} activeLocale={activeLocale} onSelect={setActiveLocale} />

      {isDefaultTab ? (
        <>
          <FormField label={t('menu.tr.name')} htmlFor="category-name">
            <Input
              id="category-name"
              ref={nameRef}
              dir={dir}
              required
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              disabled={isSubmitting}
            />
          </FormField>
          <FormField label={t('menu.tr.description')} htmlFor="category-description">
            <Textarea
              id="category-description"
              dir={dir}
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
              disabled={isSubmitting}
            />
          </FormField>
        </>
      ) : (
        <TranslationFields
          idPrefix="category-translation"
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
