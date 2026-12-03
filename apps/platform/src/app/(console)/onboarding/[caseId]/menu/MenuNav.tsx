"use client";

import { Badge, Button } from "@/components/ui";
import { IconPlus } from "@/components/icons";
import type { OnboardingMenuDraft } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MenuProblemIndex } from "@/lib/onboarding-menu-problems";
import { draftKeys, itemName, MENU_LIMITS, type ResolvedSelection } from "@/lib/onboarding-menu-workspace";
import { cn } from "@/lib/utils";

const CHIP = "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border px-3 text-start text-sm transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const chipTone = (active: boolean) => (active ? "border-primary bg-primary-soft font-medium text-foreground" : "border-border bg-surface text-foreground hover:bg-surface-2");

/**
 * Menu switcher and category rail — the Staff Menu workspace pattern: a row of menus, "All products", then the
 * categories of the selected menu (scrolling chips on a phone, a column beside the list on wider screens).
 */
export function MenuNav({ draft, resolved, defaultLocale, problems, disabled, totalCategories, onSelectMenu, onSelectCategory, onEditMenu, onEditCategory, onAddMenu, onAddCategory }: {
  draft: OnboardingMenuDraft;
  resolved: ResolvedSelection;
  defaultLocale: string;
  problems: MenuProblemIndex;
  disabled: boolean;
  totalCategories: number;
  onSelectMenu: (index: number) => void;
  onSelectCategory: (index: number | null) => void;
  onEditMenu: () => void;
  onEditCategory: () => void;
  onAddMenu: () => void;
  onAddCategory: () => void;
}) {
  const { t, fmt } = useI18n();
  const keys = draftKeys(draft);
  const menu = draft.menus[resolved.menu];
  const productCount = menu?.categories.reduce((sum, category) => sum + category.products.length, 0) ?? 0;
  const menuProblems = (index: number) => problems.countWithin([{ kind: "menus", index }]);

  return (
    <nav aria-label={t("onboarding.menuWorkspace.nav.label")} className="min-w-0 space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-muted-foreground">{t("onboarding.menu.list.menu")}</h3>
          {menu && !disabled ? <Button type="button" variant="ghost" size="sm" onClick={onEditMenu}>{t("onboarding.menuWorkspace.nav.editMenu")}</Button> : null}
        </div>
        <ul className="flex gap-2 overflow-x-auto pb-1 @3xl:max-h-40 @3xl:flex-wrap @3xl:overflow-y-auto @3xl:pb-0">
          {draft.menus.map((entry, index) => {
            const name = itemName(entry.translations, defaultLocale);
            const active = index === resolved.menu;
            const count = menuProblems(index);
            return (
              <li key={keys.menus[index]} className="shrink-0">
                <button type="button" aria-pressed={active} onClick={() => onSelectMenu(index)} className={cn(CHIP, chipTone(active))}>
                  <span className="min-w-0 truncate">{name ? <bdi>{name}</bdi> : t("onboarding.menu.item.menu", { n: fmt.number(index + 1) })}</span>
                  {index === 0 ? <Badge tone="primary">{t("onboarding.menu.primary")}</Badge> : null}
                  {count ? <Badge tone="danger">{fmt.number(count)}</Badge> : null}
                </button>
              </li>
            );
          })}
          {!disabled ? (
            <li className="shrink-0">
              <Button type="button" className="min-h-11" disabled={draft.menus.length >= MENU_LIMITS.menus} onClick={onAddMenu}>
                <IconPlus width={14} height={14} />{t("onboarding.menu.add.menu")}
              </Button>
            </li>
          ) : null}
        </ul>
      </div>

      {menu ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-muted-foreground">{t("onboarding.menu.list.category")}</h3>
            {resolved.category !== null && !disabled ? <Button type="button" variant="ghost" size="sm" onClick={onEditCategory}>{t("onboarding.menuWorkspace.nav.editCategory")}</Button> : null}
          </div>
          <ul className="flex gap-2 overflow-x-auto pb-1 @3xl:max-h-40 @3xl:flex-wrap @3xl:overflow-y-auto @3xl:pb-0">
            <li className="shrink-0">
              <button type="button" aria-pressed={resolved.category === null} onClick={() => onSelectCategory(null)} className={cn(CHIP, chipTone(resolved.category === null))}>
                <span>{t("onboarding.menuWorkspace.nav.all")}</span>
                <span className="text-xs text-muted-foreground">{fmt.number(productCount)}</span>
              </button>
            </li>
            {menu.categories.map((category, index) => {
              const name = itemName(category.translations, defaultLocale);
              const active = resolved.category === index;
              const count = problems.countWithin([{ kind: "menus", index: resolved.menu }, { kind: "categories", index }]);
              return (
                <li key={keys.categories[resolved.menu]?.[index]} className="shrink-0">
                  <button type="button" aria-pressed={active} onClick={() => onSelectCategory(index)} className={cn(CHIP, chipTone(active))}>
                    <span className="min-w-0 max-w-48 truncate">{name ? <bdi>{name}</bdi> : t("onboarding.menu.item.category", { n: fmt.number(index + 1) })}</span>
                    <span className="flex items-center gap-1.5">
                      {count ? <Badge tone="danger">{fmt.number(count)}</Badge> : null}
                      <span className="text-xs text-muted-foreground">{fmt.number(category.products.length)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {!disabled ? (
              <li className="shrink-0">
                <Button type="button" className="min-h-11" disabled={totalCategories >= MENU_LIMITS.categories} onClick={onAddCategory}>
                  <IconPlus width={14} height={14} />{t("onboarding.menu.add.category")}
                </Button>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </nav>
  );
}
