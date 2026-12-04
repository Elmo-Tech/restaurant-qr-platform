"use client";

import { Badge, Button } from "@/components/ui";
import { IconArrowLeft } from "@/components/icons";
import type { MenuImageRef, MenuTranslation } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { itemName } from "@/lib/onboarding-menu-workspace";
import type { MenuProblemIndex, Position } from "@/lib/onboarding-menu-problems";
import type { MenuImagesState } from "@/lib/use-menu-images";
import { ImagePicker } from "./ImagePicker";
import { Section } from "./MenuFields";
import { ConfirmRemove, MoveButtons } from "./OrderedRows";
import { TranslationFields, type LocaleSet } from "./TranslationFields";

/**
 * A menu or a category: names (and description) per language, a category's image, its position among its siblings and
 * removal. Menus have no image slot; the first menu is the primary menu (move another one first to change that).
 */
export function CollectionEditor({ kind, caseId, translations, image, position, locales, disabled, problems, images, index, count, onTranslations, onImage, onMove, onRemove, onBack }: {
  kind: "menu" | "category";
  caseId: string;
  translations: MenuTranslation[];
  image: MenuImageRef | null;
  position: Position[];
  locales: LocaleSet;
  disabled: boolean;
  problems: MenuProblemIndex;
  images: MenuImagesState;
  index: number;
  count: number;
  onTranslations: (translations: MenuTranslation[]) => void;
  onImage: (image: MenuImageRef | null, replaced: boolean) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
  onBack: () => void;
}) {
  const { t, fmt } = useI18n();
  const fields = problems.fieldsAt(position);
  const total = problems.countWithin(position);
  const name = itemName(translations, locales.defaultLocale) ?? t(`onboarding.menu.item.${kind}`, { n: fmt.number(index + 1) });
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onBack}>
          <IconArrowLeft width={14} height={14} className="rtl:rotate-180" />
          {t("onboarding.menuWorkspace.backToProducts")}
        </Button>
        <h3 className="min-w-0 flex-1 text-base font-semibold text-foreground"><bdi className="break-words">{name}</bdi></h3>
        {kind === "menu" && index === 0 ? <Badge tone="primary">{t("onboarding.menu.primary")}</Badge> : null}
        {total ? <Badge tone="danger">{t("onboarding.menuWorkspace.problemCount", { count: fmt.number(total) })}</Badge> : null}
      </div>
      <Section title={t(kind === "menu" ? "onboarding.menuWorkspace.section.menu" : "onboarding.menuWorkspace.section.category")}>
        <TranslationFields value={translations} locales={locales} disabled={disabled} problems={fields} description onChange={onTranslations} />
      </Section>
      {kind === "category" ? (
        <ImagePicker caseId={caseId} kind="CATEGORY" image={image} images={images} disabled={disabled} subject={name} flagged={fields.has("image")}
          query={{ names: locales.enabled.flatMap((locale) => translations.filter((entry) => entry.locale === locale && entry.name.trim()).map((entry) => entry.name.trim())).slice(0, 5) }}
          onChange={onImage} />
      ) : null}
      {!disabled ? (
        <Section title={t("onboarding.menuWorkspace.section.arrange")} hint={t(kind === "menu" ? "onboarding.menuWorkspace.menu.orderHint" : "onboarding.menuWorkspace.category.orderHint")}>
          <div className="flex flex-wrap items-center gap-2">
            <MoveButtons index={index} count={count} label={name} onMove={onMove} />
            <ConfirmRemove label={name} onRemove={onRemove} />
          </div>
        </Section>
      ) : null}
    </div>
  );
}
