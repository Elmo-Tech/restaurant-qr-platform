"use client";

import { useId, useState, type ReactNode } from "react";
import { Badge, Button } from "@/components/ui";
import type { MenuTranslation } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import { itemName, moveItem, removeAt } from "@/lib/onboarding-menu-workspace";
import { cn } from "@/lib/utils";

export type RowKind = "variant" | "group" | "option";

/** Move up / down; the pair is the keyboard and touch path to reordering (no drag handle needed). */
export function MoveButtons({ index, count, label, onMove, disabled }: {
  index: number;
  count: number;
  label: string;
  onMove: (to: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  if (count < 2) return null;
  const common = "size-9 min-w-9 px-0";
  return (
    <>
      <Button type="button" variant="ghost" className={common} disabled={disabled || index === 0} aria-label={t("onboarding.menuWorkspace.move.up", { item: label })} onClick={() => onMove(index - 1)}>
        <span aria-hidden="true">↑</span>
      </Button>
      <Button type="button" variant="ghost" className={common} disabled={disabled || index === count - 1} aria-label={t("onboarding.menuWorkspace.move.down", { item: label })} onClick={() => onMove(index + 1)}>
        <span aria-hidden="true">↓</span>
      </Button>
    </>
  );
}

/** Two-step removal: ask, then remove (an accidental tap never deletes a size or a group). */
export function ConfirmRemove({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  return asking ? (
    <div role="group" aria-label={t("onboarding.menu.remove", { item: label })} className="flex flex-wrap items-center gap-2">
      <p className="w-full text-xs text-muted-foreground">{t("onboarding.menu.removeConfirm", { item: label })}</p>
      <Button type="button" size="sm" variant="danger" onClick={onRemove}>{t("onboarding.menu.remove", { item: label })}</Button>
      <Button type="button" size="sm" onClick={() => setAsking(false)}>{t("common.back")}</Button>
    </div>
  ) : (
    <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)}>{t("onboarding.menu.remove", { item: label })}</Button>
  );
}

/**
 * An ordered, bounded list of sizes / modifier groups / options: collapsed rows showing name and price, move up/down,
 * add (up to the limit) and two-step removal. Rows have no server identity, so they are addressed by position.
 */
export function OrderedRows<T extends { translations: MenuTranslation[] }>({ kind, items, defaultLocale, disabled, limit, create, onChange, summary, problems, children }: {
  kind: RowKind;
  items: T[];
  defaultLocale: string;
  disabled: boolean;
  limit: number;
  create: () => T;
  onChange: (items: T[]) => void;
  summary?: (item: T) => ReactNode;
  /** Problems reported for the row at this position. */
  problems?: (index: number) => number;
  children: (item: T, update: (item: T) => void, index: number) => ReactNode;
}) {
  const { t, fmt } = useI18n();
  const id = useId();
  const [open, setOpen] = useState<number | null>(null);
  const canAdd = items.length < limit;
  return (
    <div className="min-w-0 space-y-2">
      {items.length ? (
        <ol className="space-y-2">
          {items.map((item, index) => {
            const label = t(`onboarding.menu.item.${kind}` as MessageKey, { n: fmt.number(index + 1) });
            const name = itemName(item.translations, defaultLocale);
            const expanded = open === index;
            const count = problems?.(index) ?? 0;
            return (
              <li key={index} className={cn("min-w-0 overflow-hidden rounded-lg border", count ? "border-danger/50" : "border-border")}>
                <div className="flex min-w-0 items-center gap-1 bg-surface-2 pe-1">
                  <button type="button" aria-expanded={expanded} aria-controls={`${id}-${index}`} onClick={() => setOpen(expanded ? null : index)}
                    className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-start text-sm focus-visible:outline-offset-[-2px]">
                    <span aria-hidden="true" className="w-3 shrink-0 text-center">{expanded ? "−" : "+"}</span>
                    <span className="shrink-0 font-medium">{label}</span>
                    {name ? <bdi className="min-w-0 break-words text-muted-foreground">{name}</bdi> : <span className="text-muted-foreground">{t("onboarding.menuWorkspace.unnamed")}</span>}
                    {summary ? <span className="text-muted-foreground">{summary(item)}</span> : null}
                    {count ? <Badge tone="danger">{t("onboarding.menuWorkspace.problemCount", { count: fmt.number(count) })}</Badge> : null}
                  </button>
                  {!disabled ? <MoveButtons index={index} count={items.length} label={label} onMove={(to) => { setOpen(to); onChange(moveItem(items, index, to)); }} /> : null}
                </div>
                {expanded ? (
                  <div id={`${id}-${index}`} className="min-w-0 space-y-4 p-3">
                    {children(item, (next) => onChange(items.map((entry, i) => (i === index ? next : entry))), index)}
                    {!disabled ? <ConfirmRemove key={index} label={label} onRemove={() => { setOpen(null); onChange(removeAt(items, index)); }} /> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : <p className="text-xs text-muted-foreground">{t("onboarding.menu.empty")}</p>}
      {!disabled ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={!canAdd} onClick={() => { setOpen(items.length); onChange([...items, create()]); }}>
            {t(`onboarding.menu.add.${kind}` as MessageKey)}
          </Button>
          {!canAdd ? <p className="text-xs text-muted-foreground">{t("onboarding.menu.limit")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
