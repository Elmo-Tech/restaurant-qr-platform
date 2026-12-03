"use client";

/* eslint-disable @next/next/no-img-element -- previews are authenticated object URLs, not optimizable static images */
import { useEffect, useRef, useState } from "react";
import { IconAlert } from "@/components/icons";
import type { MenuImageRef } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { useMenuImage } from "@/lib/use-menu-image";
import { cn } from "@/lib/utils";

const SIZE = { sm: "size-12", md: "size-20", lg: "size-28 sm:size-36" } as const;

/**
 * A square preview of a staged or food-library image. The picture is fetched with the operator's session (and its
 * object URL revoked when this unmounts); small list thumbnails load only once they scroll into view.
 */
export function ImageThumb({ caseId, image, size = "sm", label, lazy = false, className }: {
  caseId: string;
  image: MenuImageRef | null | undefined;
  size?: keyof typeof SIZE;
  /** Accessible description of the picture; decorative (empty alt) when omitted. */
  label?: string;
  lazy?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const frame = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(!lazy);
  useEffect(() => {
    const node = frame.current;
    if (!lazy || visible || !node) return;
    if (typeof IntersectionObserver === "undefined") {
      const timer = window.setTimeout(() => setVisible(true), 0);
      return () => window.clearTimeout(timer);
    }
    const observer = new IntersectionObserver((hits) => {
      if (hits.some((hit) => hit.isIntersecting)) setVisible(true);
    }, { rootMargin: "120px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [lazy, visible]);

  const { url, state, retry } = useMenuImage(caseId, image ?? null, visible);
  const box = cn("relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-surface-2 text-muted-foreground", SIZE[size], className);

  if (!image) {
    return <span ref={frame} aria-hidden="true" className={cn(box, "border-dashed border-border-strong")}><span className="text-lg">▢</span></span>;
  }
  if (state === "error") {
    return (
      <button type="button" onClick={retry} aria-label={t("onboarding.menuWorkspace.image.previewFailed")}
        className={cn(box, "border-danger/40 text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary")}>
        <IconAlert width={18} height={18} />
      </button>
    );
  }
  return (
    <span ref={frame} className={cn(box, "border-border")}>
      {url ? <img src={url} alt={label ?? ""} className="size-full object-cover" /> : (
        <span role="status" aria-label={t("onboarding.menuWorkspace.image.loading")} className="size-full animate-pulse bg-surface-2 motion-reduce:animate-none" />
      )}
    </span>
  );
}
