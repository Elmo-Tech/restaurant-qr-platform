"use client";

import { useId } from "react";
import { Badge, Button, Select } from "@/components/ui";
import { IconArrowLeft } from "@/components/icons";
import type { MenuImageRef, MenuProductDraft } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { itemName, type ProductAddress } from "@/lib/onboarding-menu-workspace";
import type { MenuProblemIndex, Position } from "@/lib/onboarding-menu-problems";
import type { MenuImagesState } from "@/lib/use-menu-images";
import { ImagePicker } from "./ImagePicker";
import { MenuField, PriceField, Section } from "./MenuFields";
import { ConfirmRemove } from "./OrderedRows";
import { ModifiersEditor, VariantsEditor } from "./ProductSections";
import { TranslationFields, type LocaleSet } from "./TranslationFields";

/**
 * One product, edited in place: names and description per language, image, price and category, sizes, modifier groups.
 * The workspace owns the draft; every change goes up through `onChange` (an image change also reports whether it
 * replaced an existing image, which the next save must confirm).
 */
export function ProductEditor({ caseId, product, address, categories, locales, currency, disabled, problems, images, onChange, onMoveToCategory, onRemove, onBack }: {
  caseId: string;
  product: MenuProductDraft;
  address: ProductAddress;
  /** The menu's categories, to move this product to another one. */
  categories: { index: number; name: string }[];
  locales: LocaleSet;
  currency: string | null;
  disabled: boolean;
  problems: MenuProblemIndex;
  images: MenuImagesState;
  onChange: (product: MenuProductDraft, replacedImage?: boolean) => void;
  onMoveToCategory: (category: number) => void;
  onRemove: () => void;
  onBack: () => void;
}) {
  const { t, fmt } = useI18n();
  const categoryId = useId();
  const position: Position[] = [
    { kind: "menus", index: address.menu },
    { kind: "categories", index: address.category },
    { kind: "products", index: address.product },
  ];
  const fields = problems.fieldsAt(position);
  const total = problems.countWithin(position);
  const name = itemName(product.translations, locales.defaultLocale) ?? t("onboarding.menuWorkspace.unnamed");

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onBack}>
          <IconArrowLeft width={14} height={14} className="rtl:rotate-180" />
          {t("onboarding.menuWorkspace.backToProducts")}
        </Button>
        <h3 className="min-w-0 flex-1 text-base font-semibold text-foreground"><bdi className="break-words">{name}</bdi></h3>
        {total ? <Badge tone="danger">{t("onboarding.menuWorkspace.problemCount", { count: fmt.number(total) })}</Badge> : null}
      </div>

      <Section title={t("onboarding.menuWorkspace.section.basics")}>
        <TranslationFields value={product.translations} locales={locales} disabled={disabled} problems={fields} description
          onChange={(translations) => onChange({ ...product, translations })} />
      </Section>

      <ImagePicker caseId={caseId} kind="PRODUCT" image={product.image ?? null} images={images} disabled={disabled} subject={name}
        flagged={fields.has("image")}
        query={{
          names: locales.enabled.flatMap((locale) => product.translations.filter((entry) => entry.locale === locale && entry.name.trim()).map((entry) => entry.name.trim())).slice(0, 5),
          descriptions: product.translations.flatMap((entry) => (entry.description?.trim() ? [entry.description.trim()] : [])).slice(0, 5),
          categoryNames: categories.filter((entry) => entry.index === address.category).map((entry) => entry.name).filter(Boolean),
        }}
        onChange={(image: MenuImageRef | null, replaced) => onChange({ ...product, image }, replaced)} />

      <Section title={t("onboarding.menuWorkspace.section.price")}>
        <PriceField label={t("onboarding.menu.price")} value={product.price} currency={currency} disabled={disabled}
          hint={product.variants.length ? t("onboarding.menuWorkspace.price.withSizes") : t("onboarding.menuWorkspace.price.hint")}
          error={fields.has("price") ? t("onboarding.menuWorkspace.problem.price") : null} onChange={(price) => onChange({ ...product, price })} />
        {categories.length > 1 ? (
          <MenuField id={categoryId} label={t("onboarding.menuWorkspace.category.label")} hint={t("onboarding.menuWorkspace.category.moveHint")}>
            {(aria) => (
              <Select id={categoryId} value={String(address.category)} disabled={disabled} onChange={(event) => onMoveToCategory(Number(event.target.value))} {...aria}>
                {categories.map((entry) => <option key={entry.index} value={entry.index}>{entry.name || t("onboarding.menu.item.category", { n: fmt.number(entry.index + 1) })}</option>)}
              </Select>
            )}
          </MenuField>
        ) : null}
      </Section>

      <VariantsEditor variants={product.variants} locales={locales} currency={currency} disabled={disabled} position={position} problems={problems}
        onChange={(variants) => onChange({ ...product, variants })} />
      <ModifiersEditor groups={product.modifierGroups} locales={locales} currency={currency} disabled={disabled} position={position} problems={problems}
        onChange={(modifierGroups) => onChange({ ...product, modifierGroups })} />

      {!disabled ? <ConfirmRemove label={name} onRemove={onRemove} /> : null}
    </div>
  );
}
