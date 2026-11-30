"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Input, Label } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import {
  approveAndPublishFoodImages,
  bulkArchiveFoodImages,
  bulkRestoreFoodImages,
  getFoodImage,
  listFoodTags,
  permanentlyDeleteFoodImage,
  saveFoodImageMetadata,
  suggestFoodTags,
  type FoodImageAsset,
  type FoodTag,
  type FoodTaxonomyGroup,
} from "@/lib/api/food-library";
import {
  canApprove,
  imageName,
  imageRef,
  ImagePreview,
  labelFor,
  LibraryDialog,
  LibraryError,
  TagPicker,
  TaxonomySelects,
  type TaxonomyChoice,
} from "./FoodLibraryControls";

type Draft = TaxonomyChoice & {
  name: string;
  nameAr: string;
  nameEn: string;
  nameIt: string;
  tags: FoodTag[];
};

function draftOf(image: FoodImageAsset): Draft {
  return {
    name: image.name,
    nameAr: image.nameAr ?? "",
    nameEn: image.nameEn ?? "",
    nameIt: image.nameIt ?? "",
    groupId: image.group?.id ?? image.category?.groupId ?? "",
    categoryId: image.categoryId ?? "",
    subcategoryId: image.subcategoryId ?? "",
    tags: image.tags,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.name === b.name &&
    a.nameAr === b.nameAr &&
    a.nameEn === b.nameEn &&
    a.nameIt === b.nameIt &&
    a.groupId === b.groupId &&
    a.categoryId === b.categoryId &&
    a.subcategoryId === b.subcategoryId &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag) => b.tags.some((other) => other.id === tag.id))
  );
}

const LEGACY_QUERY = {
  RAW: "Raw",
  COOKED: "Cooked",
  READY_TO_SERVE: "Ready to serve",
  UNSPECIFIED: "",
} as const;

export function FoodImageEditor({
  initial,
  groups,
  onChanged,
  onDeleted,
  onClose,
}: {
  initial: FoodImageAsset;
  groups: FoodTaxonomyGroup[];
  onChanged: () => void;
  onDeleted: (cleanupPending: boolean) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [image, setImage] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(initial));
  const [suggestions, setSuggestions] = useState<FoodTag[]>([]);
  const [legacyTag, setLegacyTag] = useState<FoodTag | null>(null);
  const [lookupFailed, setLookupFailed] = useState(false);
  const [lookupRetry, setLookupRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const busyRef = useRef(false);
  const dirty = !sameDraft(draft, draftOf(image));
  const archived = image.status === "ARCHIVED";
  const legacy = !image.taxonomyManaged && image.presentation !== "UNSPECIFIED";
  const missingLegacy =
    legacy && !draft.tags.some((tag) => tag.code === image.presentation);
  const disabled = archived || busy;

  useEffect(() => {
    let active = true;
    void suggestFoodTags(image.name).then(
      (tags) => {
        if (active) setSuggestions(tags);
      },
      () => {
        if (active) setSuggestions([]);
      },
    );
    if (legacy) {
      void listFoodTags(LEGACY_QUERY[image.presentation], 50).then(
        (tags) => {
          if (!active) return;
          const tag =
            tags.find((item) => item.code === image.presentation) ?? null;
          setLegacyTag(tag);
          setLookupFailed(!tag);
        },
        () => {
          if (active) setLookupFailed(true);
        },
      );
    }
    return () => {
      active = false;
    };
  }, [image.name, image.presentation, legacy, lookupRetry]);

  function change(next: Partial<Draft>) {
    setDraft((old) => ({ ...old, ...next }));
    setSaved(false);
    setError(null);
  }

  function close() {
    if (
      !busyRef.current &&
      (!dirty || window.confirm(t("food.discardChanges")))
    )
      onClose();
  }

  async function run(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await work();
    } catch (caught) {
      setError(caught);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (archived || busyRef.current || draft.name.trim().length < 2) return;
    if (
      image.status === "PUBLISHED" &&
      !window.confirm(t("food.editPublishedConfirm"))
    )
      return;
    if (missingLegacy && !window.confirm(t("food.legacyStateConfirm"))) return;
    await run(async () => {
      const result = await saveFoodImageMetadata(image.id, {
        expectedRevision: image.revision,
        name: draft.name.trim(),
        nameAr: draft.nameAr.trim() || null,
        nameEn: draft.nameEn.trim() || null,
        nameIt: draft.nameIt.trim() || null,
        categoryId: draft.categoryId || null,
        subcategoryId: draft.subcategoryId || null,
        tagIds: draft.tags.map((tag) => tag.id),
      });
      setImage(result);
      setDraft(draftOf(result));
      setSaved(true);
      onChanged();
    });
  }

  async function approve() {
    if (dirty || !canApprove(image) || busyRef.current) return;
    if (!window.confirm(t("food.publishConfirm", { count: 1 }))) return;
    await run(async () => {
      await approveAndPublishFoodImages([imageRef(image)]);
      onChanged();
      onClose();
    });
  }

  async function archiveOrRestore() {
    if (busyRef.current) return;
    if (!archived && !window.confirm(t("food.archiveConfirm"))) return;
    if (dirty && !window.confirm(t("food.discardChanges"))) return;
    await run(async () => {
      if (archived) await bulkRestoreFoodImages([imageRef(image)]);
      else await bulkArchiveFoodImages([imageRef(image)]);
      onChanged();
      onClose();
    });
  }

  async function deletePermanently() {
    if (!archived || busyRef.current) return;
    if (!window.confirm(t("food.deleteConfirm"))) return;
    await run(async () => {
      const result = await permanentlyDeleteFoodImage(imageRef(image));
      onDeleted(result.cleanupPending);
      onClose();
    });
  }

  async function reload() {
    if (dirty && !window.confirm(t("food.discardChanges"))) return;
    await run(async () => {
      const result = await getFoodImage(image.id);
      setImage(result);
      setDraft(draftOf(result));
      setLegacyTag(null);
      setLookupFailed(false);
      setLookupRetry((n) => n + 1);
      onChanged();
    });
  }

  return (
    <LibraryDialog
      title={t("food.detail")}
      wide
      busy={busy}
      onClose={close}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={busy}
            onClick={() => void archiveOrRestore()}
          >
            {t(archived ? "food.restore" : "food.archive")}
          </Button>
          <div className="ms-auto flex flex-wrap justify-end gap-2">
            {archived && (
              <Button
                type="button"
                variant="danger"
                disabled={busy}
                onClick={() => void deletePermanently()}
              >
                {t("food.deletePermanent")}
              </Button>
            )}
            {!archived && (
              <>
                <Button
                  type="button"
                  disabled={
                    busy ||
                    draft.name.trim().length < 2 ||
                    (!dirty && image.taxonomyManaged)
                  }
                  onClick={() => void save()}
                >
                  {t("food.saveDraft")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy || dirty || !canApprove(image)}
                  onClick={() => void approve()}
                >
                  {t("food.approveOne")}
                </Button>
              </>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 break-words text-sm font-semibold">
            {imageName(image, locale)}
          </span>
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
        </div>
        <div className="h-[min(32dvh,280px)] min-h-32 overflow-hidden rounded-xl bg-surface-2">
          <ImagePreview image={image} contain />
        </div>
        <LibraryError error={error} />
        {error ? (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void reload()}
          >
            {t("food.reloadImage")}
          </Button>
        ) : null}
        {saved ? <Alert tone="success">{t("food.draftSaved")}</Alert> : null}
        {!archived && <Alert>{t("food.reviewNote")}</Alert>}
        <div>
          <Label htmlFor="food-name">{t("food.name")}</Label>
          <Input
            id="food-name"
            dir="auto"
            maxLength={160}
            value={draft.name}
            disabled={disabled}
            onChange={(e) => change({ name: e.target.value })}
          />
        </div>
        <details className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            {t("food.translations")}
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="food-name-ar">{t("food.nameAr")}</Label>
              <Input
                id="food-name-ar"
                dir="rtl"
                maxLength={160}
                disabled={disabled}
                value={draft.nameAr}
                onChange={(e) => change({ nameAr: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="food-name-en">{t("food.nameEn")}</Label>
              <Input
                id="food-name-en"
                dir="ltr"
                maxLength={160}
                disabled={disabled}
                value={draft.nameEn}
                onChange={(e) => change({ nameEn: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="food-name-it">{t("food.nameIt")}</Label>
              <Input
                id="food-name-it"
                dir="ltr"
                maxLength={160}
                disabled={disabled}
                value={draft.nameIt}
                onChange={(e) => change({ nameIt: e.target.value })}
              />
            </div>
          </div>
        </details>
        <TaxonomySelects
          groups={groups}
          value={draft}
          onChange={change}
          disabled={disabled || !groups.length}
        />
        {!groups.length && (
          <Alert tone="warning">{t("food.taxonomyUnavailable")}</Alert>
        )}
        {missingLegacy && !archived && (
          <Alert tone="warning">
            <p>{t("food.legacyStateHint")}</p>
            {legacyTag && (
              <Button
                type="button"
                size="sm"
                className="mt-2"
                disabled={busy || draft.tags.length >= 30}
                onClick={() => change({ tags: [...draft.tags, legacyTag] })}
              >
                + {labelFor(legacyTag, locale)}
              </Button>
            )}
            {lookupFailed && (
              <Button
                type="button"
                size="sm"
                className="mt-2"
                disabled={busy}
                onClick={() => {
                  setLookupFailed(false);
                  setLookupRetry((n) => n + 1);
                }}
              >
                {t("common.retry")}
              </Button>
            )}
          </Alert>
        )}
        <TagPicker
          title={t("food.tags")}
          selected={draft.tags}
          suggestions={suggestions}
          onChange={(tags) => change({ tags })}
          disabled={disabled}
        />
        {!archived && (
          <p className="text-xs text-muted-foreground">
            {t("food.publishHint")}
          </p>
        )}
      </div>
    </LibraryDialog>
  );
}
