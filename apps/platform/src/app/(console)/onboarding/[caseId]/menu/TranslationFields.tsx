"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Badge, Input } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import type { MenuTranslation } from "@/lib/api/onboarding";
import { languageName, localeStatuses, setTranslation, type LocaleState } from "@/lib/onboarding-menu-workspace";
import { cn } from "@/lib/utils";
import { contentDir, MenuField, TextArea } from "./MenuFields";

export interface LocaleSet {
  defaultLocale: string;
  /** The restaurant's languages, default first. Text in any other language stays in the draft untouched. */
  enabled: string[];
}

const TAB_TONE: Record<LocaleState, "success" | "warning" | "danger" | "neutral"> = {
  complete: "success",
  missing: "neutral",
  incomplete: "warning",
};

/**
 * One item's name (and description) in each of the restaurant's languages. The default language comes first and is
 * required; every other language is optional and is never filled in automatically — a language without text says so
 * (guests then see the default language). `problems` are the fields the server reported for this item.
 */
export function TranslationFields({ value, onChange, locales, description = false, disabled, problems, nameLabel }: {
  value: MenuTranslation[];
  onChange: (value: MenuTranslation[]) => void;
  locales: LocaleSet;
  description?: boolean;
  disabled: boolean;
  problems?: ReadonlySet<string>;
  nameLabel?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(locales.defaultLocale);
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const statuses = localeStatuses(value, locales.defaultLocale, locales.enabled);
  const activeLocale = locales.enabled.includes(selected) ? selected : locales.defaultLocale;
  const status = statuses.find((entry) => entry.locale === activeLocale);
  const current = value.find((entry) => entry.locale === activeLocale);
  const inactiveLanguages = value.filter((entry) => !locales.enabled.includes(entry.locale)).map((entry) => languageName(entry.locale));
  const dir = contentDir(activeLocale);
  const language = languageName(activeLocale);
  const defaultLanguage = languageName(locales.defaultLocale);
  const nameProblem = status?.required && status.state !== "complete" ? t("onboarding.menuWorkspace.field.nameRequired", { language }) : null;
  const incomplete = status?.state === "incomplete" ? t("onboarding.menuWorkspace.field.incomplete") : null;
  const nameId = `${id}-name`;
  const descriptionId = `${id}-description`;

  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const step = event.key === "ArrowRight" ? (rtl ? -1 : 1) : event.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const target = event.key === "Home" ? 0 : event.key === "End" ? locales.enabled.length - 1
      : step ? (index + step + locales.enabled.length) % locales.enabled.length : -1;
    if (target < 0) return;
    event.preventDefault();
    const locale = locales.enabled[target] as string;
    setSelected(locale);
    tabs.current[locale]?.focus();
  }

  return (
    <div className="min-w-0 space-y-3">
      {inactiveLanguages.length ? (
        <p className="text-xs text-warning" role="status">{t("onboarding.menuWorkspace.lang.inactive", { languages: inactiveLanguages.join(" · ") })}</p>
      ) : null}
      {locales.enabled.length > 1 ? (
        <div role="tablist" aria-label={t("onboarding.menuWorkspace.lang.tabs")} className="flex flex-wrap gap-1.5">
          {statuses.map((entry, index) => {
            const isActive = entry.locale === activeLocale;
            return (
              <button
                key={entry.locale}
                ref={(node) => { tabs.current[entry.locale] = node; }}
                type="button"
                role="tab"
                id={`${id}-tab-${entry.locale}`}
                aria-selected={isActive}
                aria-controls={`${id}-panel`}
                tabIndex={isActive ? 0 : -1}
                onClick={() => setSelected(entry.locale)}
                onKeyDown={(event) => onKey(event, index)}
                className={cn(
                  "inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm transition-colors motion-reduce:transition-none",
                  isActive ? "border-primary bg-primary-soft font-medium text-foreground" : "border-border bg-surface text-muted-foreground hover:bg-surface-2",
                )}
              >
                <bdi>{languageName(entry.locale)}</bdi>
                <Badge tone={entry.required && entry.state === "missing" && problems?.has("translations") ? "danger" : TAB_TONE[entry.state]}>
                  {t(`onboarding.menuWorkspace.lang.state.${entry.required && entry.state === "missing" ? "required" : entry.state}`)}
                </Badge>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-xs font-medium text-muted-foreground">
          <bdi>{language}</bdi> · {t("onboarding.menu.defaultLocale")}
        </p>
      )}
      <div
        id={`${id}-panel`}
        role={locales.enabled.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={locales.enabled.length > 1 ? `${id}-tab-${activeLocale}` : undefined}
        className="min-w-0 space-y-3"
      >
        <MenuField id={nameId} label={nameLabel ?? t("onboarding.menu.name")} error={nameProblem ?? incomplete}
          hint={status?.required ? t("onboarding.menu.defaultLocale") : t("onboarding.menu.optionalLocale")}>
          {(aria) => (
            <Input id={nameId} lang={activeLocale} dir={dir} maxLength={120} value={current?.name ?? ""} disabled={disabled}
              className={cn(nameProblem || incomplete ? "border-danger" : null)}
              onChange={(event) => onChange(setTranslation(value, activeLocale, { name: event.target.value }, locales.defaultLocale))} {...aria} />
          )}
        </MenuField>
        {description ? (
          <MenuField id={descriptionId} label={t("onboarding.menu.description")}>
            {(aria) => (
              <TextArea id={descriptionId} lang={activeLocale} dir={dir} maxLength={500} rows={3} value={current?.description ?? ""} disabled={disabled}
                onChange={(event) => onChange(setTranslation(value, activeLocale, { description: event.target.value }, locales.defaultLocale))} {...aria} />
            )}
          </MenuField>
        ) : null}
        {status && !status.required && status.state === "missing" ? (
          <p className="text-xs text-muted-foreground">{t("onboarding.menuWorkspace.lang.missing", { language, fallback: defaultLanguage })}</p>
        ) : null}
      </div>
    </div>
  );
}
