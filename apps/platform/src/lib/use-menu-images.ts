"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getMenuImages, type MenuImageOverview, type StagedMenuImage } from "./api/onboarding-menu-images";
import { DEFAULT_IMAGE_LIMITS } from "./onboarding-menu-images";

/**
 * The case's staged images, library references (with their live status) and the upload limits. Read once when the
 * workspace opens and again whenever the case revision changes (every save can change which images are in use).
 */
export function useMenuImages(caseId: string, enabled: boolean, revision: number) {
  const [loaded, setLoaded] = useState<{ revision: number; overview: MenuImageOverview; at: number } | null>(null);
  const [failed, setFailed] = useState<number | null>(null);
  const [extra, setExtra] = useState<StagedMenuImage[]>([]);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    getMenuImages(caseId).then(
      (overview) => {
        if (!current) return;
        setLoaded({ revision, overview, at: Date.now() });
        setFailed(null);
        setExtra([]);
      },
      () => current && setFailed(revision),
    );
    return () => {
      current = false;
    };
  }, [caseId, enabled, revision, reloads]);

  const overview = useMemo<MenuImageOverview | null>(() => {
    if (!loaded) return null;
    // Images uploaded since the last read are not in it yet; they exist, so they are not "missing".
    const known = new Set(loaded.overview.staged.map((entry) => entry.id));
    const added = extra.filter((entry) => !known.has(entry.id)).map((entry) => ({ ...entry, paths: [] as string[] }));
    return { ...loaded.overview, staged: [...loaded.overview.staged, ...added] };
  }, [loaded, extra]);

  const addStaged = useCallback((image: StagedMenuImage) => setExtra((current) => [...current, image]), []);
  const reload = useCallback(() => setReloads((n) => n + 1), []);

  return {
    overview,
    limits: overview?.limits ?? DEFAULT_IMAGE_LIMITS,
    /** When the overview was read: expiry is judged against it, so rendering stays pure. */
    checkedAt: loaded?.at ?? 0,
    status: !enabled ? ("off" as const) : overview ? ("ready" as const) : failed !== null ? ("error" as const) : ("loading" as const),
    addStaged,
    reload,
  };
}

export type MenuImagesState = ReturnType<typeof useMenuImages>;
