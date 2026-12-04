"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Card, CardHeader } from "@/components/ui";
import { getMenuImages, uploadMenuImage, type StagedMenuImageStatus } from "@/lib/api/onboarding-menu-images";
import type { OnboardingCase } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { menuSaveErrorKey } from "@/lib/onboarding-menu-images";

type Decision = { action: "OMIT" } | { action: "REPLACE"; replacementImageId: string };

/**
 * Recovery AFTER the menu was committed: a prepared menu image could not be made public. The operator replaces it with
 * a new upload or continues without it; the committed menu and every other setting stay as they are, and the retry on
 * the last step finishes the job. Nothing is chosen automatically.
 */
export function MenuImageRecovery({ data, busy, onResolve }: {
  data: OnboardingCase;
  busy: boolean;
  onResolve: (imageId: string, decision: Decision, onError: (error: unknown) => void) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<{ caseId: string; revision: number; images: StagedMenuImageStatus[] | null; failed: boolean } | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const requestId = useRef(0);
  const caseId = data.id;
  const revision = data.revision;
  // Never show results belonging to an older case revision while a newer request is in flight.
  const current = result?.caseId === caseId && result.revision === revision ? result : null;
  const images = current?.images ?? null;
  const loadFailed = current?.failed ?? false;

  const load = useCallback(() => {
    const request = ++requestId.current;
    getMenuImages(caseId)
      .then((overview) => {
        if (requestId.current === request)
          setResult({ caseId, revision, images: overview.staged.filter((image) => image.unavailable), failed: false });
      })
      .catch(() => {
        if (requestId.current === request) setResult({ caseId, revision, images: null, failed: true });
      });
  }, [caseId, revision]);
  useEffect(() => {
    load();
    return () => { requestId.current += 1; };
  }, [load]);

  const fail = (caught: unknown) => setError(menuSaveErrorKey(caught) ?? "onboarding.menuRecovery.error");

  async function replace(image: StagedMenuImageStatus, file: File | undefined) {
    if (!file || busy || pending) return;
    setError(null);
    setPending(image.id);
    try {
      const uploaded = await uploadMenuImage(caseId, file);
      await onResolve(image.id, { action: "REPLACE", replacementImageId: uploaded.id }, fail);
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
      const input = inputs.current.get(image.id);
      if (input) input.value = "";
    }
  }

  async function omit(image: StagedMenuImageStatus) {
    setConfirming(null);
    setError(null);
    setPending(image.id);
    try {
      await onResolve(image.id, { action: "OMIT" }, fail);
    } finally {
      setPending(null);
    }
  }

  const working = busy || pending !== null;
  return (
    <Card>
      <CardHeader title={t("onboarding.menuRecovery.title")} description={t("onboarding.menuRecovery.intro")} />
      <div className="space-y-3 p-4 sm:p-5" aria-busy={working}>
        {images === null && !loadFailed ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
        {loadFailed ? <Alert tone="danger"><p role="alert">{t("onboarding.menuRecovery.error")}</p><Button type="button" size="sm" onClick={load}>{t("onboarding.final.refresh")}</Button></Alert> : null}
        {images?.length === 0 ? <Alert tone="info">{t("onboarding.menuRecovery.none")}</Alert> : null}
        {images?.map((image, index) => (
          <section key={image.id} aria-label={t("onboarding.menuRecovery.item", { number: index + 1 })} className="min-w-0 rounded-lg border border-border p-3">
            <p className="text-sm font-medium">{t("onboarding.menuRecovery.item", { number: index + 1 })}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t("onboarding.menuRecovery.usedBy", { count: image.paths.length })}</p>
            {image.paths.length ? <ul className="mt-1 break-all text-xs text-muted-foreground" dir="ltr">{image.paths.map((path) => <li key={path}><code>{path}</code></li>)}</ul> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <input ref={(node) => { if (node) inputs.current.set(image.id, node); }} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
                tabIndex={-1} disabled={working} onChange={(event) => void replace(image, event.target.files?.[0])} />
              <Button type="button" size="sm" disabled={working} onClick={() => inputs.current.get(image.id)?.click()}>
                {pending === image.id ? t("onboarding.menuRecovery.working") : t("onboarding.menuRecovery.replace")}
              </Button>
              <Button type="button" size="sm" variant="danger" disabled={working} aria-expanded={confirming === image.id} onClick={() => setConfirming(image.id)}>
                {t("onboarding.menuRecovery.omit")}
              </Button>
            </div>
            {confirming === image.id && !working ? (
              <Alert tone="warning" className="mt-3">
                <p>{t("onboarding.menuRecovery.confirmOmit")}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="danger" onClick={() => void omit(image)}>{t("onboarding.menuRecovery.confirmOmitYes")}</Button>
                  <Button type="button" size="sm" onClick={() => setConfirming(null)}>{t("onboarding.menuRecovery.confirmCancel")}</Button>
                </div>
              </Alert>
            ) : null}
          </section>
        ))}
        {images ? <p className="text-xs text-muted-foreground">{t("onboarding.menuRecovery.then")}</p> : null}
        <div aria-live="polite" className="min-h-4">
          {error ? <p role="alert" className="text-xs font-medium text-danger">{t(error)}</p> : null}
        </div>
      </div>
    </Card>
  );
}
