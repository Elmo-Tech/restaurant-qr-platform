"use client";

import { useId } from "react";
import type { MenuChoiceDraft, MenuModifierGroupDraft } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { MENU_LIMITS } from "@/lib/onboarding-menu-workspace";
import type { MenuProblemIndex, Position } from "@/lib/onboarding-menu-problems";
import { Input } from "@/components/ui";
import { MenuField, PriceField, Section } from "./MenuFields";
import { OrderedRows } from "./OrderedRows";
import { TranslationFields, type LocaleSet } from "./TranslationFields";

interface Shared {
  locales: LocaleSet;
  currency: string | null;
  disabled: boolean;
  /** Where the product sits in the draft, to look up the problems reported for its sizes / groups / options. */
  position: Position[];
  problems: MenuProblemIndex;
}

const blankText = (locale: string) => ({ translations: [{ locale, name: "" }] });
const blankChoice = (locale: string): MenuChoiceDraft => ({ ...blankText(locale), price: "" });

/** Sizes (variants): each size has its own name per language and its own full price. */
export function VariantsEditor({ variants, onChange, ...shared }: Shared & { variants: MenuChoiceDraft[]; onChange: (variants: MenuChoiceDraft[]) => void }) {
  const { t } = useI18n();
  const { locales, currency, disabled, position, problems } = shared;
  const at = (index: number) => [...position, { kind: "variants" as const, index }];
  return (
    <Section title={t("onboarding.menu.list.variant")} hint={t("onboarding.menuWorkspace.variants.hint")}>
      <OrderedRows kind="variant" items={variants} defaultLocale={locales.defaultLocale} disabled={disabled} limit={MENU_LIMITS.variants}
        create={() => blankChoice(locales.defaultLocale)} onChange={onChange} problems={(index) => problems.countWithin(at(index))}
        summary={(variant) => (variant.price ? <bdi dir="ltr">{variant.price}{currency ? ` ${currency}` : ""}</bdi> : null)}>
        {(variant, update, index) => {
          const fields = problems.fieldsAt(at(index));
          return (
            <>
              <TranslationFields value={variant.translations} locales={locales} disabled={disabled} problems={fields} onChange={(translations) => update({ ...variant, translations })} />
              <PriceField label={t("onboarding.menu.fullPrice")} value={variant.price} currency={currency} disabled={disabled}
                error={fields.has("price") ? t("onboarding.menuWorkspace.problem.price") : null} onChange={(price) => update({ ...variant, price })} />
            </>
          );
        }}
      </OrderedRows>
    </Section>
  );
}

function SelectionCount({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <MenuField id={id} label={label}>
      {(aria) => (
        <Input id={id} type="number" min={0} max={32} step={1} inputMode="numeric" dir="ltr" className="text-start" value={String(value)} disabled={disabled}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isInteger(next) && next >= 0 && next <= 32) onChange(next);
          }} {...aria} />
      )}
    </MenuField>
  );
}

/** Modifier groups and their options: min / max selections per group, a name and an extra charge per option. */
export function ModifiersEditor({ groups, onChange, ...shared }: Shared & { groups: MenuModifierGroupDraft[]; onChange: (groups: MenuModifierGroupDraft[]) => void }) {
  const { t } = useI18n();
  const { locales, currency, disabled, position, problems } = shared;
  const groupAt = (index: number) => [...position, { kind: "modifierGroups" as const, index }];
  return (
    <Section title={t("onboarding.menu.list.group")} hint={t("onboarding.menuWorkspace.modifiers.hint")}>
      <OrderedRows kind="group" items={groups} defaultLocale={locales.defaultLocale} disabled={disabled} limit={MENU_LIMITS.groups}
        create={() => ({ ...blankText(locales.defaultLocale), minSelections: 0, maxSelections: 1, options: [] })} onChange={onChange}
        problems={(index) => problems.countWithin(groupAt(index))}
        summary={(group) => <span>{t("onboarding.menuWorkspace.modifiers.range", { min: group.minSelections, max: group.maxSelections })}</span>}>
        {(group, update, groupIndex) => {
          const fields = problems.fieldsAt(groupAt(groupIndex));
          const optionAt = (index: number) => [...groupAt(groupIndex), { kind: "options" as const, index }];
          return (
            <>
              <TranslationFields value={group.translations} locales={locales} disabled={disabled} problems={fields} description
                onChange={(translations) => update({ ...group, translations })} />
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectionCount label={t("onboarding.menu.min")} value={group.minSelections} disabled={disabled} onChange={(minSelections) => update({ ...group, minSelections })} />
                <SelectionCount label={t("onboarding.menu.max")} value={group.maxSelections} disabled={disabled} onChange={(maxSelections) => update({ ...group, maxSelections })} />
              </div>
              {fields.has("minSelections") || fields.has("maxSelections") ? (
                <p className="text-xs font-medium text-danger">{t("onboarding.menuWorkspace.problem.selections")}</p>
              ) : null}
              {fields.has("options") ? <p className="text-xs font-medium text-danger">{t("onboarding.menuWorkspace.problem.options")}</p> : null}
              <OrderedRows kind="option" items={group.options} defaultLocale={locales.defaultLocale} disabled={disabled} limit={MENU_LIMITS.options}
                create={() => blankChoice(locales.defaultLocale)} onChange={(options) => update({ ...group, options })}
                problems={(index) => problems.countWithin(optionAt(index))}
                summary={(option) => (option.price ? <bdi dir="ltr">+{option.price}{currency ? ` ${currency}` : ""}</bdi> : null)}>
                {(option, updateOption, optionIndex) => {
                  const optionFields = problems.fieldsAt(optionAt(optionIndex));
                  return (
                    <>
                      <TranslationFields value={option.translations} locales={locales} disabled={disabled} problems={optionFields}
                        onChange={(translations) => updateOption({ ...option, translations })} />
                      <PriceField label={t("onboarding.menu.extraPrice")} value={option.price} currency={currency} disabled={disabled}
                        error={optionFields.has("price") ? t("onboarding.menuWorkspace.problem.price") : null} onChange={(price) => updateOption({ ...option, price })} />
                    </>
                  );
                }}
              </OrderedRows>
            </>
          );
        }}
      </OrderedRows>
    </Section>
  );
}
