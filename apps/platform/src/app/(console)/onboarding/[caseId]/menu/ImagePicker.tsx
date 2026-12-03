"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Alert, Badge, Button } from "@/components/ui";
import type { MenuImageRef } from "@/lib/api/onboarding";
import { deleteMenuImage, uploadMenuImage, type FoodImageCandidate, type SuggestionRowInput } from "@/lib/api/onboarding-menu-images";
import { useI18n } from "@/lib/i18n/client";
import { imageFileProblem, imageIssue, menuImageErrorKey } from "@/lib/onboarding-menu-images";
import type { MenuImagesState } from "@/lib/use-menu-images";
import { FoodLibraryPicker } from "./FoodLibraryPicker";
import { ImageThumb } from "./ImageThumb";
import { Section } from "./MenuFields";

interface Pending {
  ref: MenuImageRef;
  /** What the operator picked (file name or library name), shown next to the preview. */
  label: string;
}

/**
 * Image of a product or category: the current picture (clearly labelled), upload / replace / remove, and the food
 * image library. A replacement is never applied silently: the new picture is shown beside the current one and takes
 * effect only on an explicit "Replace current image"; the draft key is then sent as confirmed with the next save.
 */
export function ImagePicker({ caseId, kind, image, onChange, images, disabled, query, flagged, subject }: {
  caseId: string;
  kind: "PRODUCT" | "CATEGORY";
  image: MenuImageRef | null;
  onChange: (image: MenuImageRef | null, replaced: boolean) => void;
  images: MenuImagesState;
  disabled: boolean;
  query: Omit<SuggestionRowInput, "rowId" | "kind">;
  /** The server reported a problem with this item's image. */
  flagged: boolean;
  /** The item's name, for accessible labels. */
  subject: string;
}) {
  const { t, fmt } = useI18n();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<ReturnType<typeof menuImageErrorKey> | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { overview, limits } = images;
  const issue = imageIssue(image, overview, images.checkedAt);
  const staged = image?.source === "STAGED" ? overview?.staged.find((entry) => entry.id === image.imageId) : undefined;
  const libraryName = image?.source === "LIBRARY" ? overview?.library.find((entry) => entry.imageId === image.imageId)?.name : undefined;
  const locked = disabled || uploading;
  const latest = useRef({ image, onChange, addStaged: images.addStaged });
  const mounted = useRef(false);
  useEffect(() => { latest.current = { image, onChange, addStaged: images.addStaged }; }, [image, onChange, images.addStaged]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function apply(next: MenuImageRef) {
    onChange(next, image !== null);
    setPending(null);
    setError(null);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const problem = imageFileProblem(file, limits);
    if (problem) { setError(problem); return; }
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadMenuImage(caseId, file);
      // Navigation may have unmounted this editor; never apply an upload to a stale draft or another item.
      if (!mounted.current) return;
      const current = latest.current;
      current.addStaged(uploaded);
      const ref: MenuImageRef = { source: "STAGED", imageId: uploaded.id };
      if (current.image) setPending({ ref, label: file.name });
      else current.onChange(ref, false);
    } catch (caught) {
      if (mounted.current) setError(menuImageErrorKey(caught));
    } finally {
      if (mounted.current) setUploading(false);
    }
  }

  function cancelPending() {
    // A picture uploaded just for this comparison is not referenced by any saved draft: drop it now.
    if (pending?.ref.source === "STAGED") void deleteMenuImage(caseId, pending.ref.imageId).catch(() => undefined);
    setPending(null);
  }

  function pickLibrary(candidate: FoodImageCandidate) {
    setError(null);
    setPending({ ref: { source: "LIBRARY", imageId: candidate.imageId, revision: candidate.revision }, label: candidate.name });
  }

  const currentLabel = image
    ? image.source === "STAGED" ? t("onboarding.menuWorkspace.image.sourceStaged") : t("onboarding.menuWorkspace.image.sourceLibrary")
    : t("onboarding.menuWorkspace.image.none");

  return (
    <Section id={`${id}-section`} title={t("onboarding.menuWorkspace.image.title")} hint={t(kind === "PRODUCT" ? "onboarding.menuWorkspace.image.hintProduct" : "onboarding.menuWorkspace.image.hintCategory")}>
      {error ? <Alert tone="danger">{t(error)}</Alert> : null}
      {flagged || issue ? (
        <Alert tone="warning">
          {t(issue === "REVISION_CHANGED" ? "onboarding.menuWorkspace.image.issue.revision" : issue === "UNAVAILABLE" ? "onboarding.menuWorkspace.image.issue.unavailable" : issue === "EXPIRED" ? "onboarding.menuWorkspace.image.issue.expired" : "onboarding.menuWorkspace.image.issue.flagged")}
        </Alert>
      ) : null}
      {images.status === "error" ? (
        <Alert tone="warning">
          <p>{t("onboarding.menuWorkspace.image.statusFailed")}</p>
          <Button size="sm" className="mt-2" onClick={images.reload}>{t("common.retry")}</Button>
        </Alert>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <ImageThumb caseId={caseId} image={image} size="lg" label={image ? t("onboarding.menuWorkspace.image.currentAlt", { name: subject }) : undefined} />
        <div className="min-w-0 flex-1 basis-48 space-y-2">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {t("onboarding.menuWorkspace.image.current")}
            <Badge tone={image ? "primary" : "neutral"}>{currentLabel}</Badge>
          </p>
          {libraryName ? <p className="text-xs text-muted-foreground"><bdi>{libraryName}</bdi></p> : null}
          {staged ? <p className="text-xs text-muted-foreground">{t("onboarding.menuWorkspace.image.expires", { when: fmt.dateTime(staged.expiresAt) })}</p> : null}
          {!disabled ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={locked} onClick={() => fileInput.current?.click()}>
                {t(uploading ? "onboarding.menuWorkspace.image.uploading" : image ? "onboarding.menuWorkspace.image.replace" : "onboarding.menuWorkspace.image.upload")}
              </Button>
              {image && !confirmRemove ? <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={() => setConfirmRemove(true)}>{t("onboarding.menuWorkspace.image.remove")}</Button> : null}
            </div>
          ) : null}
          <input ref={fileInput} id={`${id}-file`} type="file" accept={limits.mimeTypes.join(",")} className="sr-only" tabIndex={-1} aria-label={t("onboarding.menuWorkspace.image.fileLabel", { name: subject })}
            disabled={locked} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void onFile(file); }} />
          <p className="text-xs text-muted-foreground">{t("onboarding.menuWorkspace.image.limits", { size: fmt.number(Math.round(limits.maxBytes / (1024 * 1024))), days: fmt.number(limits.retentionDays) })}</p>
        </div>
      </div>
      {confirmRemove ? (
        <Alert tone="warning">
          <p>{t("onboarding.menuWorkspace.image.removeConfirm", { name: subject })}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="danger" size="sm" onClick={() => { setConfirmRemove(false); onChange(null, false); }}>{t("onboarding.menuWorkspace.image.removeAction")}</Button>
            <Button type="button" size="sm" onClick={() => setConfirmRemove(false)}>{t("common.back")}</Button>
          </div>
        </Alert>
      ) : null}
      {pending ? (
        <div role="group" aria-label={t("onboarding.menuWorkspace.image.compare")} className="space-y-3 rounded-lg border border-primary/40 bg-primary-soft/40 p-3">
          <p className="text-sm font-medium">{t(image ? "onboarding.menuWorkspace.image.replaceQuestion" : "onboarding.menuWorkspace.image.useQuestion", { name: subject })}</p>
          <div className="flex flex-wrap items-start gap-4">
            {image ? (
              <figure className="space-y-1 text-center text-xs">
                <ImageThumb caseId={caseId} image={image} size="md" />
                <figcaption className="font-medium">{t("onboarding.menuWorkspace.image.current")}</figcaption>
              </figure>
            ) : null}
            <figure className="space-y-1 text-center text-xs">
              <ImageThumb caseId={caseId} image={pending.ref} size="md" />
              <figcaption className="max-w-28 font-medium"><bdi className="break-words">{pending.label}</bdi></figcaption>
            </figure>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="sm" disabled={disabled} onClick={() => apply(pending.ref)}>
              {t(image ? "onboarding.menuWorkspace.image.replaceAction" : "onboarding.menuWorkspace.image.useAction")}
            </Button>
            <Button type="button" size="sm" onClick={cancelPending}>{t("onboarding.menuWorkspace.image.cancel")}</Button>
          </div>
        </div>
      ) : null}
      {!disabled ? (
        <div className="space-y-2 border-t border-border pt-3">
          <h4 className="text-[13px] font-semibold">{t("onboarding.menuWorkspace.library.title")}</h4>
          <p className="text-xs text-muted-foreground">{t("onboarding.menuWorkspace.library.hint")}</p>
          <FoodLibraryPicker caseId={caseId} query={{ kind, ...query }} disabled={locked}
            pendingId={pending?.ref.source === "LIBRARY" ? pending.ref.imageId : null} onPick={pickLibrary} />
        </div>
      ) : null}
    </Section>
  );
}
