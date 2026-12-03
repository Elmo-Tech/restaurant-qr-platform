"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Input } from "@/components/ui";
import {
  browseFoodLibrary,
  suggestMenuImages,
  type FoodImageCandidate,
  type SuggestionRowInput,
} from "@/lib/api/onboarding-menu-images";
import { useI18n } from "@/lib/i18n/client";
import { menuImageErrorKey } from "@/lib/onboarding-menu-images";
import { cn } from "@/lib/utils";
import { ImageThumb } from "./ImageThumb";

const PAGE = 24;

type Load<T> = { status: "idle" | "loading" | "ready" | "error"; items: T[]; error?: ReturnType<typeof menuImageErrorKey>; total?: number };

/**
 * Food image library for one product or category: suggestions for its names, and a browsable, searchable catalogue.
 * Nothing is requested until the operator asks, and nothing is ever applied here: choosing a picture only hands it to
 * the image section, which asks for explicit confirmation.
 */
export function FoodLibraryPicker({ caseId, query, disabled, pendingId, onPick }: {
  caseId: string;
  query: Omit<SuggestionRowInput, "rowId">;
  disabled: boolean;
  /** The library image currently waiting for confirmation, if any. */
  pendingId: string | null;
  onPick: (candidate: FoodImageCandidate) => void;
}) {
  const { t, fmt } = useI18n();
  const [mode, setMode] = useState<"suggest" | "browse" | null>(null);
  const [suggestions, setSuggestions] = useState<Load<FoodImageCandidate>>({ status: "idle", items: [] });
  const [browse, setBrowse] = useState<Load<FoodImageCandidate>>({ status: "idle", items: [] });
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const needsNameId = useId();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const canSuggest = query.names.some((name) => name.trim().length >= 2);

  async function suggest() {
    setMode("suggest");
    setSuggestions({ status: "loading", items: [] });
    try {
      const rows = await suggestMenuImages(caseId, [{ rowId: "item", ...query }]);
      if (alive.current) setSuggestions({ status: "ready", items: rows[0]?.candidates ?? [] });
    } catch (caught) {
      if (alive.current) setSuggestions({ status: "error", items: [], error: menuImageErrorKey(caught) });
    }
  }

  async function loadBrowse(text: string, offset: number) {
    setMode("browse");
    setBrowse((current) => ({ status: "loading", items: offset ? current.items : [], total: current.total }));
    try {
      const page = await browseFoodLibrary(caseId, { query: text, limit: PAGE, offset });
      if (alive.current) setBrowse((current) => ({ status: "ready", items: offset ? [...current.items, ...page.items] : page.items, total: page.total }));
    } catch (caught) {
      if (alive.current) setBrowse((current) => ({ status: "error", items: offset ? current.items : [], error: menuImageErrorKey(caught) }));
    }
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    setApplied(search);
    void loadBrowse(search, 0);
  }

  const view = mode === "suggest" ? suggestions : mode === "browse" ? browse : null;
  const grid = (items: FoodImageCandidate[]) => (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {items.map((item) => {
        const picked = pendingId === item.imageId;
        return (
          <li key={`${item.imageId}:${item.revision}`}>
            <button type="button" disabled={disabled} aria-pressed={picked} onClick={() => onPick(item)}
              className={cn(
                "flex w-full min-w-0 flex-col items-center gap-1.5 rounded-lg border p-2 text-center text-xs transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60",
                picked ? "border-primary bg-primary-soft" : "border-border bg-surface hover:bg-surface-2",
              )}>
              <ImageThumb caseId={caseId} image={{ source: "LIBRARY", imageId: item.imageId, revision: item.revision }} size="md" lazy />
              <bdi className="line-clamp-2 min-w-0 break-words font-medium text-foreground">{item.name}</bdi>
              <span className="text-muted-foreground">{picked ? t("onboarding.menuWorkspace.library.picked") : t("onboarding.menuWorkspace.library.pick")}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled || !canSuggest || suggestions.status === "loading"} onClick={() => void suggest()}
          aria-describedby={canSuggest ? undefined : needsNameId}>
          {t(suggestions.status === "loading" ? "onboarding.menuWorkspace.library.suggesting" : "onboarding.menuWorkspace.library.suggest")}
        </Button>
        <Button type="button" size="sm" disabled={disabled} aria-expanded={mode === "browse"}
          onClick={() => (mode === "browse" ? setMode(null) : void loadBrowse(applied, 0))}>
          {t("onboarding.menuWorkspace.library.browse")}
        </Button>
      </div>
      {!canSuggest ? <p id={needsNameId} className="text-xs text-muted-foreground">{t("onboarding.menuWorkspace.library.needsName")}</p> : null}
      {mode === "browse" ? (
        <form onSubmit={onSearch} role="search" className="flex flex-wrap items-center gap-2">
          <Input type="search" value={search} maxLength={100} className="min-w-0 flex-1 basis-48" disabled={disabled}
            aria-label={t("onboarding.menuWorkspace.library.search")} placeholder={t("onboarding.menuWorkspace.library.search")}
            onChange={(event) => setSearch(event.target.value)} />
          <Button type="submit" disabled={disabled || browse.status === "loading"}>{t("onboarding.menuWorkspace.library.searchAction")}</Button>
        </form>
      ) : null}
      {view ? (
        <div aria-busy={view.status === "loading"} className="space-y-2">
          {view.status === "loading" && !view.items.length ? <p role="status" className="text-sm text-muted-foreground">{t("onboarding.menuWorkspace.library.loading")}</p> : null}
          {view.status === "error" ? (
            <Alert tone="danger">
              <p>{t(view.error ?? "onboarding.menuWorkspace.image.error.generic")}</p>
              <Button size="sm" className="mt-2" onClick={() => void (mode === "suggest" ? suggest() : loadBrowse(applied, 0))}>{t("common.retry")}</Button>
            </Alert>
          ) : null}
          {view.status === "ready" && !view.items.length ? (
            <p className="text-sm text-muted-foreground">{t(mode === "suggest" ? "onboarding.menuWorkspace.library.noSuggestions" : "onboarding.menuWorkspace.library.noResults")}</p>
          ) : null}
          {view.items.length ? (
            <>
              <p className="text-xs font-medium text-muted-foreground">
                {t(mode === "suggest" ? "onboarding.menuWorkspace.library.suggested" : "onboarding.menuWorkspace.library.results", { count: fmt.number(view.total ?? view.items.length) })}
              </p>
              {grid(view.items)}
            </>
          ) : null}
          {mode === "browse" && view.total !== undefined && view.items.length < view.total ? (
            <Button type="button" size="sm" disabled={browse.status === "loading"} onClick={() => void loadBrowse(applied, browse.items.length)}>
              {t("onboarding.menuWorkspace.library.more")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
