"use client";

/* eslint-disable @next/next/no-img-element -- previews require the Platform session */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Input, Label, Select } from "@/components/ui";
import { IconX } from "@/components/icons";
import { useI18n } from "@/lib/i18n/client";
import type { Translate } from "@/lib/i18n/translate";
import { ApiError, isNetworkFailure } from "@/lib/api/errors";
import {
  foodImagePreviewUrl,
  listFoodTags,
  type FoodImageAsset,
  type FoodTag,
  type FoodTaxonomyGroup,
} from "@/lib/api/food-library";

export const MAX_TAGS = 30;
export const labelFor = (
  item: { nameAr: string; nameEn: string },
  locale: string,
) => (locale === "ar" ? item.nameAr : item.nameEn);
export const imageName = (image: FoodImageAsset, locale: string) =>
  (locale === "ar" ? image.nameAr : image.nameEn) || image.name;
export const imageRef = ({ id, revision }: FoodImageAsset) => ({
  id,
  expectedRevision: revision,
});
export const canApprove = (image: FoodImageAsset) =>
  image.status === "DRAFT" &&
  image.taxonomyManaged &&
  !!image.categoryId &&
  image.name.trim().length >= 2 &&
  image.tags.length > 0 &&
  image.tags.length <= MAX_TAGS;
export const canEdit = (image: FoodImageAsset) => image.status !== "ARCHIVED";

export function requestError(error: unknown, t: Translate) {
  if (isNetworkFailure(error)) return t("food.networkError");
  if (error instanceof ApiError) {
    if (error.code === "FOOD_IMAGE_CHANGED") return t("food.changed");
    if (error.code === "FOOD_IMAGE_IN_USE") return t("food.deleteInUse");
    if (error.code === "FOOD_IMAGE_DELETE_MEDIA_INVALID")
      return t("food.deleteMediaInvalid");
    if (error.code === "FOOD_IMAGE_NOT_ARCHIVED")
      return t("food.deleteArchiveFirst");
    if (error.code === "FOOD_IMAGE_MEDIA_INVALID")
      return t("food.mediaInvalid");
    if (error.status === 401) return t("food.sessionExpired");
    if (error.status === 403) return t("food.accessDenied");
    if (error.code === "FOOD_STATE_TAG_CONFLICT")
      return t("food.stateConflict");
    if (error.code === "FOOD_STATE_TAG_MISSING")
      return t("food.taxonomyUnavailable");
    if (error.code === "FOOD_TAG_LIMIT") return t("food.tagLimit");
    if (
      error.code === "FOOD_SUBCATEGORY_INVALID" ||
      error.code === "FOOD_CATEGORY_UNKNOWN"
    )
      return t("food.invalidCategory");
    if (error.code === "FOOD_IMAGE_METADATA_REQUIRED")
      return t("food.publishHint");
    return t("food.genericError") + " (" + (error.code ?? error.status) + ")";
  }
  return t("food.genericError");
}

export type TaxonomyChoice = {
  groupId: string;
  categoryId: string;
  subcategoryId: string;
};
export const EMPTY_CHOICE: TaxonomyChoice = {
  groupId: "",
  categoryId: "",
  subcategoryId: "",
};

export function TaxonomySelects({
  groups,
  value,
  onChange,
  disabled,
  filter = false,
}: {
  groups: FoodTaxonomyGroup[];
  value: TaxonomyChoice;
  onChange: (next: TaxonomyChoice) => void;
  disabled?: boolean;
  filter?: boolean;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const group = groups.find((item) => item.id === value.groupId);
  const category = group?.categories.find(
    (item) => item.id === value.categoryId,
  );
  const noChoice = t(filter ? "food.any" : "food.notAssigned");
  return (
    <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
      <div className="min-w-0">
        <Label htmlFor={id + "-group"}>{t("food.group")}</Label>
        <Select
          id={id + "-group"}
          value={value.groupId}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              groupId: e.target.value,
              categoryId: "",
              subcategoryId: "",
            })
          }
        >
          <option value="">{noChoice}</option>
          {groups.map((item) => (
            <option key={item.id} value={item.id}>
              {labelFor(item, locale)}
            </option>
          ))}
        </Select>
      </div>
      <div className="min-w-0">
        <Label htmlFor={id + "-category"}>{t("food.category")}</Label>
        <Select
          id={id + "-category"}
          value={value.categoryId}
          disabled={disabled || !group}
          onChange={(e) =>
            onChange({
              ...value,
              categoryId: e.target.value,
              subcategoryId: "",
            })
          }
        >
          <option value="">{noChoice}</option>
          {group?.categories.map((item) => (
            <option key={item.id} value={item.id}>
              {labelFor(item, locale)}
            </option>
          ))}
        </Select>
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <Label htmlFor={id + "-subcategory"}>{t("food.subcategory")}</Label>
        <Select
          id={id + "-subcategory"}
          value={value.subcategoryId}
          disabled={disabled || !category || !category.subcategories.length}
          onChange={(e) =>
            onChange({ ...value, subcategoryId: e.target.value })
          }
        >
          <option value="">{noChoice}</option>
          {category?.subcategories.map((item) => (
            <option key={item.id} value={item.id}>
              {labelFor(item, locale)}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/** Selections retain their full labels even when the search results change. */
export function TagPicker({
  title,
  selected,
  onChange,
  disabled,
  suggestions = [],
  max = MAX_TAGS,
}: {
  title: string;
  selected: FoodTag[];
  onChange: (tags: FoodTag[]) => void;
  disabled?: boolean;
  suggestions?: FoodTag[];
  max?: number;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    query: string;
    items: FoodTag[];
    error?: unknown;
  } | null>(null);
  useEffect(() => {
    if (!query.trim() || disabled) return;
    let active = true;
    const timer = setTimeout(() => {
      void listFoodTags(query.trim(), 30).then(
        (items) => {
          if (active) setResult({ query, items });
        },
        (error: unknown) => {
          if (active) setResult({ query, items: [], error });
        },
      );
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, retry, disabled]);
  const selectedIds = new Set(selected.map((tag) => tag.id));
  const add = (tag: FoodTag) => {
    if (!disabled && !selectedIds.has(tag.id) && selected.length < max) {
      onChange([...selected, tag]);
      setQuery("");
      setResult(null);
    }
  };
  const searchItems =
    result?.query === query
      ? result.items.filter((tag) => !selectedIds.has(tag.id))
      : [];
  const pending = query.trim() && result?.query !== query;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <Label htmlFor={id}>{title}</Label>
        <span className="shrink-0 text-xs tabular text-muted-foreground">
          {selected.length}/{max}
        </span>
      </div>
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((tag) => (
            <button
              type="button"
              key={tag.id}
              disabled={disabled}
              aria-label={t("food.removeTag") + ": " + labelFor(tag, locale)}
              onClick={() =>
                onChange(selected.filter((item) => item.id !== tag.id))
              }
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-primary-soft px-2.5 py-2 text-xs font-medium text-primary-text disabled:opacity-70"
            >
              <span className="break-words">{labelFor(tag, locale)}</span>
              <IconX width={13} height={13} />
            </button>
          ))}
        </div>
      )}
      {!disabled && (
        <>
          <Input
            id={id}
            type="search"
            value={query}
            placeholder={t("food.tagsSearch")}
            onChange={(e) => {
              setQuery(e.target.value);
              setResult(null);
            }}
          />
          {suggestions.some((tag) => !selectedIds.has(tag.id)) && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                {t("food.tagSuggestion")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestions
                  .filter((tag) => !selectedIds.has(tag.id))
                  .map((tag) => (
                    <Button
                      type="button"
                      size="sm"
                      key={tag.id}
                      disabled={selected.length >= max}
                      onClick={() => add(tag)}
                    >
                      + {labelFor(tag, locale)}
                    </Button>
                  ))}
              </div>
            </div>
          )}
          {!!query.trim() && (
            <div
              className="max-h-44 overflow-y-auto rounded-lg border border-border"
              aria-live="polite"
            >
              {pending ? (
                <p className="p-3 text-xs text-muted-foreground">
                  {t("common.loading")}
                </p>
              ) : result?.error ? (
                <div className="space-y-2 p-2">
                  <p className="text-xs text-danger">
                    {requestError(result.error, t)}
                  </p>
                  <Button
                    size="sm"
                    onClick={() => {
                      setResult(null);
                      setRetry((n) => n + 1);
                    }}
                  >
                    {t("common.retry")}
                  </Button>
                </div>
              ) : searchItems.length ? (
                searchItems.map((tag) => (
                  <button
                    type="button"
                    key={tag.id}
                    disabled={selected.length >= max}
                    onClick={() => add(tag)}
                    className="flex min-h-10 w-full flex-wrap items-center justify-between gap-1 border-b border-border px-3 py-2 text-start text-xs last:border-0 hover:bg-surface-2 disabled:opacity-50"
                  >
                    <span>{labelFor(tag, locale)}</span>
                    <span dir="ltr" className="break-all text-muted-foreground">
                      {tag.code}
                    </span>
                  </button>
                ))
              ) : (
                <p className="p-3 text-xs text-muted-foreground">
                  {t("food.tagNone")}
                </p>
              )}
            </div>
          )}
          {selected.length >= max && (
            <p className="text-xs text-warning">{t("food.tagLimit")}</p>
          )}
        </>
      )}
    </div>
  );
}

/** The native modal is in the browser top layer, traps focus and restores it on close. */
export function LibraryDialog({
  title,
  children,
  footer,
  onClose,
  busy = false,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const focused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      document.body.style.overflow = previous;
      if (focused?.isConnected) focused.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className={
        "m-auto max-h-[calc(100dvh-24px)] w-[calc(100%-24px)] overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-pop backdrop:bg-black/60 open:flex open:flex-col " +
        (wide ? "max-w-[760px]" : "max-w-[540px]")
      }
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
        <h2 id={id} className="min-w-0 text-base font-semibold">
          {title}
        </h2>
        <Button
          type="button"
          variant="ghost"
          aria-label={t("food.close")}
          disabled={busy}
          onClick={onClose}
        >
          <IconX />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
        {children}
      </div>
      <footer className="shrink-0 border-t border-border px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-5">
        {footer}
      </footer>
    </dialog>
  );
}

export function ImagePreview({
  image,
  contain = false,
  onOpen,
}: {
  image: FoodImageAsset;
  contain?: boolean;
  onOpen?: () => void;
}) {
  const { t, locale } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const url =
    foodImagePreviewUrl(image.id) + (attempt ? "?retry=" + attempt : "");
  const preview = (
    <img
      key={url}
      src={url}
      alt={imageName(image, locale)}
      loading={contain ? "eager" : "lazy"}
      onError={() => setFailed(true)}
      className={
        "h-full w-full " + (contain ? "object-contain" : "object-cover")
      }
    />
  );
  return failed ? (
    <div className="flex h-full min-h-20 flex-col items-center justify-center gap-2 bg-surface-2 p-2 text-center text-xs text-muted-foreground">
      <span>{t("food.previewUnavailable")}</span>
      <Button
        type="button"
        size="sm"
        onClick={() => {
          setAttempt((n) => n + 1);
          setFailed(false);
        }}
      >
        {t("common.retry")}
      </Button>
    </div>
  ) : onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t("food.detail") + ": " + imageName(image, locale)}
      className="block h-full w-full"
    >
      {preview}
    </button>
  ) : (
    preview
  );
}

export function LibraryError({ error }: { error: unknown }) {
  const { t } = useI18n();
  return error ? <Alert tone="danger">{requestError(error, t)}</Alert> : null;
}
