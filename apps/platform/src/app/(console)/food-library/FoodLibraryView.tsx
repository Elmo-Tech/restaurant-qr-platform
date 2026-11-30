"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui";
import { IconPlus, IconSearch } from "@/components/icons";
import { useI18n } from "@/lib/i18n/client";
import {
  approveAndPublishFoodImages,
  bulkArchiveFoodImages,
  bulkEditFoodImages,
  bulkRestoreFoodImages,
  getFoodTaxonomy,
  listFoodImages,
  uploadFoodImage,
  type FoodImageAsset,
  type FoodImageStatus,
  type FoodTag,
  type FoodTaxonomyGroup,
  type ImageFilters,
} from "@/lib/api/food-library";
import { FoodImageEditor } from "./FoodImageEditor";
import { PendingDeletionPanel } from "./PendingDeletionPanel";
import {
  canApprove,
  canEdit,
  EMPTY_CHOICE,
  imageName,
  imageRef,
  ImagePreview,
  labelFor,
  LibraryDialog,
  LibraryError,
  requestError,
  TagPicker,
  TaxonomySelects,
  type TaxonomyChoice,
} from "./FoodLibraryControls";

const PAGE_SIZE = 24;
const MAX_FILES = 30;
const MAX_BYTES = 5 * 1024 * 1024;
const EMPTY_FILTERS: ImageFilters = {
  search: "",
  status: "",
  classification: "",
  ...EMPTY_CHOICE,
};
type Feedback = { tone: "success" | "danger" | "warning"; text: string } | null;
type Action = "approve" | "archive" | "restore";

function ImageCard({
  image,
  selected,
  onSelect,
  onOpen,
}: {
  image: FoodImageAsset;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const name = imageName(image, locale);
  return (
    <article
      className={
        "min-w-0 overflow-hidden rounded-xl border bg-surface transition-shadow hover:shadow-card " +
        (selected ? "border-primary ring-1 ring-primary" : "border-border")
      }
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-surface-2">
        <ImagePreview image={image} onOpen={onOpen} />
        <label className="absolute start-2 top-2 grid size-9 cursor-pointer place-items-center rounded-lg border border-border bg-surface/95 shadow-card">
          <input
            type="checkbox"
            checked={selected}
            onChange={onSelect}
            aria-label={t("food.select") + ": " + name}
            className="size-4 accent-primary"
          />
        </label>
        <span className="absolute end-2 top-2">
          <Badge
            tone={
              image.status === "PUBLISHED"
                ? "success"
                : image.status === "ARCHIVED"
                  ? "neutral"
                  : "warning"
            }
          >
            {t(("food." + image.status) as "food.DRAFT")}
          </Badge>
        </span>
      </div>
      <div className="space-y-2 p-3">
        <button
          type="button"
          onClick={onOpen}
          className="block w-full truncate text-start text-sm font-semibold hover:text-primary-text"
          title={name}
        >
          {name}
        </button>
        <p className="min-h-8 text-xs leading-relaxed text-muted-foreground">
          {image.category ? (
            <>
              {labelFor(image.category, locale)}
              {image.subcategory
                ? " / " + labelFor(image.subcategory, locale)
                : ""}
            </>
          ) : (
            t("food.unclassified")
          )}
        </p>
        <div className="flex min-h-6 flex-wrap gap-1">
          {image.tags.slice(0, 3).map((tag) => (
            <span
              key={tag.id}
              title={tag.nameIt}
              className="max-w-full truncate rounded-md bg-surface-2 px-1.5 py-1 text-[11px] text-muted-foreground"
            >
              {labelFor(tag, locale)}
            </span>
          ))}
          {image.tags.length > 3 && (
            <span className="self-center text-xs text-muted-foreground">
              +{image.tags.length - 3}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
          {image.status === "DRAFT" && !canApprove(image) ? (
            <span className="text-[11px] text-warning">
              {t("food.incomplete")}
            </span>
          ) : image.status === "DRAFT" ? (
            <span className="text-[11px] text-success">
              {t("food.readyForApproval")}
            </span>
          ) : (
            <span />
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ms-auto min-h-9"
            onClick={onOpen}
            aria-label={t("food.edit") + ": " + name}
          >
            {t("food.edit")}
          </Button>
        </div>
      </div>
    </article>
  );
}

function BulkEditor({
  images,
  groups,
  onClose,
  onChanged,
}: {
  images: FoodImageAsset[];
  groups: FoodTaxonomyGroup[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState<"keep" | "assign" | "clear">("keep");
  const [choice, setChoice] = useState<TaxonomyChoice>(EMPTY_CHOICE);
  const [add, setAdd] = useState<FoodTag[]>([]);
  const [remove, setRemove] = useState<FoodTag[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const conflict = add.some((tag) =>
    remove.some((other) => other.id === tag.id),
  );
  const ready =
    !conflict &&
    (mode !== "keep" || add.length > 0 || remove.length > 0) &&
    (mode !== "assign" || !!choice.categoryId);
  async function apply() {
    if (!ready || busyRef.current) return;
    if (
      images.some((image) => image.status === "PUBLISHED") &&
      !window.confirm(t("food.editPublishedConfirm"))
    )
      return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await bulkEditFoodImages({
        images: images.map(imageRef),
        ...(mode === "assign"
          ? {
              categoryId: choice.categoryId,
              subcategoryId: choice.subcategoryId || null,
            }
          : {}),
        ...(mode === "clear" ? { categoryId: null, subcategoryId: null } : {}),
        ...(add.length ? { addTagIds: add.map((tag) => tag.id) } : {}),
        ...(remove.length ? { removeTagIds: remove.map((tag) => tag.id) } : {}),
      });
      onChanged();
      onClose();
    } catch (caught) {
      setError(caught);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return (
    <LibraryDialog
      title={t("food.bulk")}
      busy={busy}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!ready || busy}
            onClick={() => void apply()}
          >
            {t("food.bulkApply")}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Alert>{t("food.bulkHint")}</Alert>
        <Badge tone="primary">
          {t("food.selected", { count: images.length })}
        </Badge>
        <LibraryError error={error} />
        <div>
          <Label htmlFor="food-bulk-category-mode">{t("food.category")}</Label>
          <Select
            id="food-bulk-category-mode"
            value={mode}
            disabled={busy}
            onChange={(e) => {
              setMode(e.target.value as typeof mode);
              setChoice(EMPTY_CHOICE);
            }}
          >
            <option value="keep">{t("food.keepCategory")}</option>
            <option value="assign" disabled={!groups.length}>
              {t("food.assignCategory")}
            </option>
            <option value="clear">{t("food.clearCategory")}</option>
          </Select>
        </div>
        {mode === "assign" && (
          <TaxonomySelects
            groups={groups}
            value={choice}
            onChange={setChoice}
            disabled={busy}
          />
        )}
        <TagPicker
          title={t("food.addTags")}
          selected={add}
          onChange={setAdd}
          disabled={busy}
        />
        <TagPicker
          title={t("food.removeTags")}
          selected={remove}
          onChange={setRemove}
          disabled={busy}
        />
        {conflict && <Alert tone="danger">{t("food.tagConflict")}</Alert>}
      </div>
    </LibraryDialog>
  );
}

function UploadDialog({
  files,
  onClose,
  onUploaded,
}: {
  files: File[];
  onClose: () => void;
  onUploaded: (failed: number, total: number) => void;
}) {
  const { t } = useI18n();
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  async function upload() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let cursor = 0,
      done = 0,
      failed = 0;
    await Promise.all(
      Array.from({ length: Math.min(3, files.length) }, async () => {
        while (cursor < files.length) {
          const file = files[cursor++];
          try {
            await uploadFoodImage(file);
          } catch {
            failed++;
          } finally {
            done++;
            setProgress(done);
          }
        }
      }),
    );
    busyRef.current = false;
    setBusy(false);
    onUploaded(failed, files.length);
  }
  return (
    <LibraryDialog
      title={t("food.uploadTitle")}
      busy={busy}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={busy || !files.length}
            onClick={() => void upload()}
          >
            {busy
              ? t("food.uploading", { done: progress, total: files.length })
              : t("food.uploadNow")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{t("food.uploadHint")}</p>
        <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {files.map((file, i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-2 p-3 text-xs"
            >
              <span className="min-w-0 break-all" dir="auto">
                {file.name}
              </span>
              <span className="shrink-0 text-muted-foreground" dir="ltr">
                {Math.ceil(file.size / 1024)} KB
              </span>
            </div>
          ))}
        </div>
        {busy && (
          <progress
            aria-label={t("food.uploading", {
              done: progress,
              total: files.length,
            })}
            value={progress}
            max={files.length}
            className="h-2 w-full accent-primary"
          />
        )}
      </div>
    </LibraryDialog>
  );
}

/** Server-owned taxonomy and revision-safe lifecycle; only the current page is selected. */
export function FoodLibraryView() {
  const { t } = useI18n();
  const [filters, setFilters] = useState<ImageFilters>(EMPTY_FILTERS);
  const [filterTags, setFilterTags] = useState<FoodTag[]>([]);
  const [tagFilterOpen, setTagFilterOpen] = useState(false);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [images, setImages] = useState<FoodImageAsset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [reload, setReload] = useState(0);
  const [groups, setGroups] = useState<FoodTaxonomyGroup[]>([]);
  const [taxonomyError, setTaxonomyError] = useState<unknown>(null);
  const [taxonomyRetry, setTaxonomyRetry] = useState(0);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<FoodImageAsset | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [bulk, setBulk] = useState<FoodImageAsset[] | null>(null);
  const [confirmation, setConfirmation] = useState<{
    action: Action;
    images: FoodImageAsset[];
  } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    void getFoodTaxonomy().then(
      (rows) => {
        if (active) {
          setGroups(rows);
          setTaxonomyError(null);
        }
      },
      (error: unknown) => {
        if (active) {
          setGroups([]);
          setTaxonomyError(error);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [taxonomyRetry]);

  useEffect(() => {
    const request = ++generation.current;
    let active = true;
    const timer = setTimeout(() => {
      void listFoodImages({ ...filters, page, pageSize: PAGE_SIZE }).then(
        (result) => {
          if (!active || request !== generation.current) return;
          if (page > 1 && result.items.length === 0 && result.total > 0) {
            setPage(Math.max(1, Math.ceil(result.total / PAGE_SIZE)));
            return;
          }
          setImages(result.items);
          setTotal(result.total);
          setLoadError(null);
          setLoading(false);
        },
        (error: unknown) => {
          if (!active || request !== generation.current) return;
          setImages([]);
          setTotal(0);
          setLoadError(error);
          setSelected([]);
          setLoading(false);
        },
      );
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [filters, page, reload]);

  function invalidate() {
    generation.current++;
    setLoading(true);
    setLoadError(null);
    setSelected([]);
  }
  function refresh() {
    invalidate();
    setReload((n) => n + 1);
  }
  function changeFilter(next: Partial<ImageFilters>) {
    invalidate();
    setFeedback(null);
    setPage(1);
    setFilters((old) => ({ ...old, ...next }));
  }
  function reset() {
    setFilterTags([]);
    changeFilter({ ...EMPTY_FILTERS, tagIds: [] });
  }
  function goPage(next: number) {
    invalidate();
    setPage(next);
    setFeedback(null);
  }

  const chosen =
    loading || loadError
      ? []
      : images.filter((image) => selected.includes(image.id));
  const approveReady = chosen.length > 0 && chosen.every(canApprove);
  const editReady = chosen.length > 0 && chosen.every(canEdit);
  const restoreReady =
    chosen.length > 0 && chosen.every((image) => image.status === "ARCHIVED");
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canSelectAll = !loading && !loadError && images.length > 0;
  function toggle(id: string) {
    setSelected((old) =>
      old.includes(id) ? old.filter((item) => item !== id) : [...old, id],
    );
  }

  function chooseFiles(input: FileList | null) {
    const list = Array.from(input ?? []);
    if (fileRef.current) fileRef.current.value = "";
    if (!list.length) return;
    if (
      list.length > MAX_FILES ||
      list.some(
        (file) =>
          file.size > MAX_BYTES ||
          !["image/jpeg", "image/png", "image/webp"].includes(file.type),
      )
    ) {
      setFeedback({ tone: "danger", text: t("food.uploadHint") });
      return;
    }
    setFeedback(null);
    setFiles(list);
  }

  function startAction(action: Action) {
    if (
      action === "approve"
        ? !approveReady
        : action === "archive"
          ? !editReady
          : !restoreReady
    )
      return;
    setConfirmed(false);
    setActionError(null);
    setConfirmation({ action, images: chosen });
  }

  async function runAction() {
    if (
      !confirmation ||
      busyRef.current ||
      (confirmation.action === "approve" && !confirmed)
    )
      return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const refs = confirmation.images.map(imageRef);
      if (confirmation.action === "approve")
        await approveAndPublishFoodImages(refs);
      else if (confirmation.action === "archive")
        await bulkArchiveFoodImages(refs);
      else await bulkRestoreFoodImages(refs);
      setFeedback({
        tone: "success",
        text: t(
          confirmation.action === "approve"
            ? "food.published"
            : confirmation.action === "archive"
              ? "food.archivedBatch"
              : "food.restoredBatch",
          { count: refs.length },
        ),
      });
      setConfirmation(null);
      refresh();
    } catch (caught) {
      setActionError(caught);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0">
      <PageHeader
        title={t("food.title")}
        description={t("food.subtitle")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/food-library/tags"
              className="inline-flex h-10 items-center rounded-lg border border-border-strong bg-surface px-4 text-sm hover:bg-surface-2"
            >
              {t("tag.title")}
            </Link>
            <Button variant="primary" onClick={() => fileRef.current?.click()}>
              <IconPlus />
              {t("food.upload")}
            </Button>
          </div>
        }
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="sr-only"
        aria-label={t("food.chooseFiles")}
        onChange={(e) => chooseFiles(e.target.files)}
      />
      {feedback && (
        <Alert tone={feedback.tone} className="mb-4">
          {feedback.text}
        </Alert>
      )}
      {taxonomyError ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Alert tone="danger">{requestError(taxonomyError, t)}</Alert>
          <Button size="sm" onClick={() => setTaxonomyRetry((n) => n + 1)}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      <PendingDeletionPanel refreshKey={reload} />
      <Card className="min-w-0 overflow-hidden">
        <div className="space-y-3 border-b border-border p-3 sm:p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(130px,180px)_minmax(130px,180px)]">
            <div className="col-span-2 sm:col-span-1">
              <Label htmlFor="food-search">{t("food.searchLabel")}</Label>
              <div className="relative">
                <span className="pointer-events-none absolute inset-y-0 start-3 flex items-center text-muted-foreground">
                  <IconSearch width={17} />
                </span>
                <Input
                  id="food-search"
                  className="ps-10"
                  placeholder={t("food.search")}
                  value={filters.search ?? ""}
                  onChange={(e) => changeFilter({ search: e.target.value })}
                />
              </div>
            </div>
            <Button
              size="sm"
              className="col-span-2 sm:hidden"
              aria-expanded={advancedFiltersOpen}
              aria-controls="food-status-field food-classification-field food-taxonomy-filters"
              onClick={() => setAdvancedFiltersOpen((open) => !open)}
            >
              {t("food.advancedFilters")}
              {filters.status || filters.classification || filters.groupId ? " •" : ""}
            </Button>
            <div
              id="food-status-field"
              className={advancedFiltersOpen ? "" : "hidden sm:block"}
            >
              <Label htmlFor="food-status">{t("food.status")}</Label>
              <Select
                id="food-status"
                value={filters.status ?? ""}
                onChange={(e) =>
                  changeFilter({
                    status: e.target.value as FoodImageStatus | "",
                  })
                }
              >
                <option value="">{t("food.any")}</option>
                {(["DRAFT", "PUBLISHED", "ARCHIVED"] as const).map((status) => (
                  <option key={status} value={status}>
                    {t(("food." + status) as "food.DRAFT")}
                  </option>
                ))}
              </Select>
            </div>
            <div
              id="food-classification-field"
              className={advancedFiltersOpen ? "" : "hidden sm:block"}
            >
              <Label htmlFor="food-classification">
                {t("food.classification")}
              </Label>
              <Select
                id="food-classification"
                value={filters.classification ?? ""}
                onChange={(e) =>
                  changeFilter({
                    classification: e.target
                      .value as ImageFilters["classification"],
                    ...EMPTY_CHOICE,
                  })
                }
              >
                <option value="">{t("food.any")}</option>
                <option value="CLASSIFIED">{t("food.classified")}</option>
                <option value="UNCLASSIFIED">{t("food.unclassified")}</option>
              </Select>
            </div>
          </div>
          <div
            id="food-taxonomy-filters"
            className={advancedFiltersOpen ? "" : "hidden sm:block"}
          >
            <TaxonomySelects
              groups={groups}
              value={{
                groupId: filters.groupId ?? "",
                categoryId: filters.categoryId ?? "",
                subcategoryId: filters.subcategoryId ?? "",
              }}
              filter
              disabled={
                !groups.length || filters.classification === "UNCLASSIFIED"
              }
              onChange={changeFilter}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              aria-expanded={tagFilterOpen}
              onClick={() => setTagFilterOpen((open) => !open)}
            >
              {t("food.filterTags")}
              {filterTags.length ? " (" + filterTags.length + ")" : ""}
            </Button>
            <Button size="sm" variant="ghost" onClick={reset}>
              {t("food.resetFilters")}
            </Button>
            <Button size="sm" variant="ghost" onClick={refresh}>
              {t("food.refresh")}
            </Button>
          </div>
          {tagFilterOpen && (
            <div className="max-w-2xl rounded-lg border border-border p-3">
              <TagPicker
                title={t("food.filterTags")}
                selected={filterTags}
                onChange={(tags) => {
                  setFilterTags(tags);
                  changeFilter({ tagIds: tags.map((tag) => tag.id) });
                }}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                {t("food.filterTagsHint")}
              </p>
            </div>
          )}
        </div>
        <div className="space-y-3 border-b border-border p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="text-sm font-medium text-muted-foreground"
              aria-live="polite"
            >
              {loading
                ? t("common.loading")
                : loadError
                  ? "—"
                  : t("food.results", { count: total })}
            </span>
            {canSelectAll && (
              <label className="flex min-h-9 cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={chosen.length === images.length}
                  onChange={() =>
                    setSelected(
                      chosen.length === images.length
                        ? []
                        : images.map((image) => image.id),
                    )
                  }
                />
                {t("food.selectPage")}
              </label>
            )}
          </div>
          {chosen.length > 0 && (
            <div className="space-y-2 rounded-lg bg-surface-2 p-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="primary">
                  {t("food.selected", { count: chosen.length })}
                </Badge>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelected([])}
                >
                  {t("food.clearSelection")}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={!editReady}
                  onClick={() => setBulk(chosen)}
                >
                  {t("food.bulk")}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!approveReady}
                  onClick={() => startAction("approve")}
                >
                  {t("food.publish")}
                </Button>
                <Button
                  size="sm"
                  disabled={!editReady}
                  onClick={() => startAction("archive")}
                >
                  {t("food.archiveSelected")}
                </Button>
                <Button
                  size="sm"
                  disabled={!restoreReady}
                  onClick={() => startAction("restore")}
                >
                  {t("food.restoreSelected")}
                </Button>
              </div>
              {!approveReady && (
                <p className="text-xs text-muted-foreground">
                  {t("food.publishHint")}
                </p>
              )}
            </div>
          )}
        </div>
        {loading ? (
          <div
            className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 xl:grid-cols-4"
            aria-busy="true"
          >
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton aspect-square" />
            ))}
          </div>
        ) : loadError ? (
          <div className="space-y-3 p-5">
            <LibraryError error={loadError} />
            <Button onClick={refresh}>{t("common.retry")}</Button>
          </div>
        ) : images.length ? (
          <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:p-4 xl:grid-cols-4">
            {images.map((image) => (
              <ImageCard
                key={image.id}
                image={image}
                selected={selected.includes(image.id)}
                onSelect={() => toggle(image.id)}
                onOpen={() => setDetail(image)}
              />
            ))}
          </div>
        ) : (
          <p className="p-10 text-center text-sm text-muted-foreground">
            {t("food.empty")}
          </p>
        )}
        {!loading && !loadError && totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-3">
            <Button
              size="sm"
              disabled={page === 1}
              onClick={() => goPage(page - 1)}
            >
              {t("common.previous")}
            </Button>
            <span className="text-xs tabular text-muted-foreground">
              {page} / {totalPages}
            </span>
            <Button
              size="sm"
              disabled={page >= totalPages}
              onClick={() => goPage(page + 1)}
            >
              {t("common.next")}
            </Button>
          </div>
        )}
      </Card>
      {detail && (
        <FoodImageEditor
          key={detail.id}
          initial={detail}
          groups={groups}
          onClose={() => setDetail(null)}
          onChanged={refresh}
          onDeleted={(pending) => {
            setFeedback({
              tone: pending ? "warning" : "success",
              text: t(pending ? "food.deletePending" : "food.deleteDone"),
            });
            refresh();
          }}
        />
      )}
      {bulk && (
        <BulkEditor
          images={bulk}
          groups={groups}
          onClose={() => setBulk(null)}
          onChanged={() => {
            setFeedback({ tone: "success", text: t("food.bulkApplied") });
            refresh();
          }}
        />
      )}
      {!!files.length && (
        <UploadDialog
          files={files}
          onClose={() => setFiles([])}
          onUploaded={(failed, totalFiles) => {
            setFiles([]);
            setFilterTags([]);
            changeFilter({ ...EMPTY_FILTERS, tagIds: [], status: "DRAFT" });
            setFeedback(
              failed
                ? {
                    tone: "warning",
                    text: t("food.uploadOutcome", {
                      done: totalFiles - failed,
                      failed,
                    }),
                  }
                : { tone: "success", text: t("food.uploadFinished") },
            );
          }}
        />
      )}
      {confirmation && (
        <LibraryDialog
          title={t(
            confirmation.action === "approve"
              ? "food.publish"
              : confirmation.action === "archive"
                ? "food.archiveSelected"
                : "food.restoreSelected",
          )}
          busy={busy}
          onClose={() => setConfirmation(null)}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              <Button disabled={busy} onClick={() => setConfirmation(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={
                  busy || (confirmation.action === "approve" && !confirmed)
                }
                onClick={() => void runAction()}
              >
                {t(
                  confirmation.action === "approve"
                    ? "food.publish"
                    : confirmation.action === "archive"
                      ? "food.archiveSelected"
                      : "food.restoreSelected",
                )}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <p className="text-sm">
              {t(
                confirmation.action === "approve"
                  ? "food.publishConfirm"
                  : confirmation.action === "archive"
                    ? "food.archiveBatchConfirm"
                    : "food.restoreBatchConfirm",
                { count: confirmation.images.length },
              )}
            </p>
            <LibraryError error={actionError} />
            {actionError ? (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setConfirmation(null);
                  refresh();
                }}
              >
                {t("food.refresh")}
              </Button>
            ) : null}
            {confirmation.action === "approve" && (
              <label className="flex min-h-11 items-start gap-2 rounded-lg border border-border p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-primary"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                <span>{t("food.visualConfirmation")}</span>
              </label>
            )}
          </div>
        </LibraryDialog>
      )}
    </div>
  );
}
