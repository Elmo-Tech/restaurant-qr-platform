"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { Alert, Button, Card, CardHeader, Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api/errors";
import { fetchOnboardingBrandingPreview, type OnboardingBrandingAsset, type OnboardingCase } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  BRANDING_ACCEPT,
  BRANDING_KINDS,
  brandingDimensionProblem,
  brandingErrorKey,
  brandingFileProblem,
  brandingSizeParts,
  type BrandingKind,
} from "@/lib/onboarding-branding";

type OnError = (error: unknown) => void;

/** Reads the picture's pixel size in the browser (raster only; SVG never reaches here). */
function readDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    const done = (value: { width: number; height: number } | null) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    image.onload = () => done({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => done(null);
    image.src = url;
  });
}

/**
 * Optional onboarding step: logo and cover image staged on the case (the restaurant does not exist yet) and attached
 * automatically when it is created. Client checks are hints; the server validates the real content.
 */
export function BrandingStep({ data, disabled, busy, onUpload, onRemove }: {
  data: OnboardingCase;
  /** Locked unless the case is editable or in branding recovery (see `brandingRecoverable`). */
  disabled: boolean;
  busy: boolean;
  onUpload: (kind: BrandingKind, file: File, onError: OnError) => Promise<boolean>;
  onRemove: (kind: BrandingKind, onError: OnError) => Promise<boolean>;
}) {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader title={t("onboarding.branding.title")} description={t("onboarding.branding.intro")} />
      <div className="space-y-4 p-4 sm:p-5">
        <Alert tone="info">{t("onboarding.branding.optional")}</Alert>
        {disabled ? <Alert tone="warning">{t("onboarding.branding.locked")}</Alert> : null}
        {data.brandingRecoverable && !disabled ? <Alert tone="warning">{t("onboarding.branding.recovery")}</Alert> : null}
        <div className="grid gap-4 md:grid-cols-2">
          {BRANDING_KINDS.map((kind) => (
            <BrandingCard key={kind} caseId={data.id} kind={kind} asset={data.branding[kind]}
              disabled={disabled || (data.branding[kind].attached && !data.brandingRecoverable) || (data.brandingRecoverable && !data.branding[kind].present)} busy={busy} onUpload={onUpload} onRemove={onRemove} />
          ))}
        </div>
      </div>
    </Card>
  );
}

function BrandingCard({ caseId, kind, asset, disabled, busy, onUpload, onRemove }: {
  caseId: string;
  kind: BrandingKind;
  asset: OnboardingBrandingAsset;
  disabled: boolean;
  busy: boolean;
  onUpload: (kind: BrandingKind, file: File, onError: OnError) => Promise<boolean>;
  onRemove: (kind: BrandingKind, onError: OnError) => Promise<boolean>;
}) {
  const { t, fmt } = useI18n();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<"upload" | "remove" | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [success, setSuccess] = useState<MessageKey | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ key: string; url: string | null; failed: boolean } | null>(null);
  const working = pending !== null || busy;
  const locked = disabled || working;
  // A new upload changes `stagedAt`, so the preview is fetched again; nothing is cached by the browser either.
  const previewKey = asset.present ? `${asset.stagedAt}:${asset.attached}` : null;

  useEffect(() => {
    if (!previewKey) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    fetchOnboardingBrandingPreview(caseId, kind)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url: objectUrl, failed: false });
      })
      .catch(() => {
        if (!cancelled) setPreview({ key: previewKey, url: null, failed: true });
      });
    return () => {
      cancelled = true;
      // The object URL is revoked when the image changes and when the step unmounts.
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [caseId, kind, previewKey]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const reportError: OnError = (caught) => setError(brandingErrorKey(caught instanceof ApiError ? caught.code : null));

  async function choose(file: File | undefined) {
    if (!file || locked) return;
    setSuccess(null);
    setConfirming(false);
    const early = brandingFileProblem(file);
    if (early) return setError(early);
    const size = await readDimensions(file);
    const dimension = size ? brandingDimensionProblem(kind, size.width, size.height) : "onboarding.branding.error.unreadable";
    if (dimension) return setError(dimension);
    setError(null);
    setPending("upload");
    try {
      if (await onUpload(kind, file, reportError)) setSuccess("onboarding.branding.uploaded");
    } finally {
      setPending(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setError(null);
    setSuccess(null);
    setConfirming(false);
    setPending("remove");
    try {
      if (await onRemove(kind, reportError)) setSuccess("onboarding.branding.removed");
    } finally {
      setPending(null);
    }
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    void choose(event.dataTransfer.files[0]);
  }

  const title = t(kind === "logo" ? "onboarding.branding.logo.title" : "onboarding.branding.cover.title");
  const hint = t(kind === "logo" ? "onboarding.branding.logo.hint" : "onboarding.branding.cover.hint");
  const showImage = asset.present && preview?.key === previewKey && preview.url;
  const size = asset.bytes ? brandingSizeParts(asset.bytes) : null;
  const hasMarker = asset.expired && !asset.present;

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-lg border border-border p-3 sm:p-4">
      <h3 id={`${id}-title`} className="text-sm font-semibold">{title}</h3>
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p>

      <div className="mt-3">
        {asset.present ? (
          <div className="space-y-2">
            <div className={`flex items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-2 ${kind === "logo" ? "h-40" : "aspect-[16/6] max-h-44 w-full"}`}>
              {showImage ? (
                // eslint-disable-next-line @next/next/no-img-element -- a private blob: URL (authenticated preview), not optimisable.
                <img src={preview.url ?? undefined} alt={t(kind === "logo" ? "onboarding.branding.previewAlt.logo" : "onboarding.branding.previewAlt.cover")}
                  className={kind === "logo" ? "max-h-full max-w-full object-contain" : "h-full w-full object-cover"} />
              ) : preview?.key === previewKey && preview.failed ? (
                <p className="px-3 text-center text-xs text-danger">{t("onboarding.branding.previewError")}</p>
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </div>
            <p className="text-xs text-muted-foreground" dir="auto">
              {t("onboarding.branding.facts", {
                type: (asset.contentType ?? "").replace("image/", "").toUpperCase(),
                size: size ? fmt.number(size.value) : "",
                unit: size?.unit ?? "",
                width: fmt.number(asset.width ?? 0),
                height: fmt.number(asset.height ?? 0),
              })}
            </p>
            <p className="text-xs text-muted-foreground">
              {asset.attached ? t("onboarding.branding.attached") : asset.expiresAt ? t("onboarding.branding.keptUntil", { date: fmt.date(asset.expiresAt) }) : null}
            </p>
          </div>
        ) : null}

        {hasMarker ? (
          <Alert tone="warning" className="mb-2">{t(kind === "logo" ? "onboarding.branding.expired.logo" : "onboarding.branding.expired.cover")}</Alert>
        ) : null}

        {!asset.present && !disabled ? (
          <label htmlFor={`${id}-file`}
            onDragOver={(event) => { event.preventDefault(); if (!locked) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-3 py-4 text-center text-sm transition-colors focus-within:ring-2 focus-within:ring-ring/40 ${dragging ? "border-primary bg-surface-2" : "border-border-strong"} ${locked ? "cursor-not-allowed opacity-60" : "hover:bg-surface-2"}`}>
            <span>{t("onboarding.branding.drop")}</span>
            <span className="text-xs font-medium text-primary">{pending === "upload" ? t("onboarding.branding.uploading") : t("onboarding.branding.choose")}</span>
          </label>
        ) : null}

        <input ref={inputRef} id={`${id}-file`} type="file" accept={BRANDING_ACCEPT} className="sr-only" tabIndex={asset.present ? -1 : 0}
          aria-describedby={`${id}-hint ${error ? `${id}-error` : ""}`.trim()} disabled={locked}
          onChange={(event) => void choose(event.target.files?.[0])} />
      </div>

      {asset.present && !disabled ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={locked} onClick={() => inputRef.current?.click()}>
            {pending === "upload" ? t("onboarding.branding.uploading") : t("onboarding.branding.replace")}
          </Button>
          <Button type="button" size="sm" variant="danger" disabled={locked} aria-expanded={confirming} onClick={() => setConfirming(true)}>
            {pending === "remove" ? t("onboarding.branding.removing") : t("onboarding.branding.remove")}
          </Button>
        </div>
      ) : null}

      {hasMarker && !disabled ? (
        <div className="mt-2">
          <Button type="button" size="sm" disabled={locked} onClick={() => void remove()}>{t("onboarding.branding.dismiss")}</Button>
        </div>
      ) : null}

      {confirming && !locked ? (
        <Alert tone="warning" className="mt-3">
          <p>{t("onboarding.branding.confirmRemove")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="danger" onClick={() => void remove()}>{t("onboarding.branding.confirmRemoveYes")}</Button>
            <button ref={confirmRef} type="button" className="inline-flex h-8 items-center rounded-lg border border-border-strong px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
              onClick={() => setConfirming(false)}>{t("onboarding.branding.confirmCancel")}</button>
          </div>
        </Alert>
      ) : null}

      <div aria-live="polite" className="mt-2 min-h-4">
        {error ? <p id={`${id}-error`} role="alert" className="text-xs font-medium text-danger">{t(error)}</p> : null}
        {!error && success ? <p role="status" className="text-xs font-medium text-success">{t(success)}</p> : null}
      </div>
    </section>
  );
}
