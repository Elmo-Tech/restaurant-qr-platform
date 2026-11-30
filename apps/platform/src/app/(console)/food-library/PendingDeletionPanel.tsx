"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import {
  listPendingFoodImageDeletions,
  retryFoodImageCleanup,
  type PendingFoodImageDeletion,
} from "@/lib/api/food-library";
import { LibraryError } from "./FoodLibraryControls";

/** Durable retry queue for already deleted records. No media path is exposed. */
export function PendingDeletionPanel({ refreshKey }: { refreshKey: number }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<PendingFoodImageDeletion[]>([]);
  const [readError, setReadError] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [stillPending, setStillPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const busyRef = useRef(false);
  useEffect(() => {
    let active = true;
    void listPendingFoodImageDeletions().then(
      (result) => {
        if (!active) return;
        setRows(result);
        setReadError(false);
      },
      () => {
        if (!active) return;
        setReadError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [refreshKey, reload]);

  async function retry(id: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(id);
    setError(null);
    setStillPending(false);
    try {
      const result = await retryFoodImageCleanup(id);
      setStillPending(result.cleanupPending);
      setReload((n) => n + 1);
    } catch (caught) {
      setError(caught);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  if (readError)
    return (
      <Alert tone="warning" className="mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{t("food.pendingDeletesUnavailable")}</span>
          <Button size="sm" onClick={() => setReload((n) => n + 1)}>
            {t("common.retry")}
          </Button>
        </div>
      </Alert>
    );
  if (!rows.length) return null;
  return (
    <Alert tone="warning" className="mb-4">
      <div className="space-y-3">
        <h2 className="font-semibold">{t("food.pendingDeletes")}</h2>
        <p>{t("food.pendingDeletesHint")}</p>
        <LibraryError error={error} />
        {stillPending && <p role="status">{t("food.deletePending")}</p>}
        {rows.map((row) => (
          <div
            key={row.imageId}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
          >
            <span className="min-w-0 break-all" dir="auto">
              {row.name}
            </span>
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() => void retry(row.imageId)}
            >
              {t("food.retryCleanup")}
            </Button>
          </div>
        ))}
      </div>
    </Alert>
  );
}
