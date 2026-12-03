"use client";

import { Badge, Button, EmptyState, Input } from "@/components/ui";
import { IconPlus, IconSearch } from "@/components/icons";
import { useI18n } from "@/lib/i18n/client";
import type { MenuProblemIndex } from "@/lib/onboarding-menu-problems";
import { imageIssue } from "@/lib/onboarding-menu-images";
import { itemName, languageName, localeStatuses, MENU_LIMITS, productPriceLabel, type ProductRow } from "@/lib/onboarding-menu-workspace";
import type { MenuImagesState } from "@/lib/use-menu-images";
import { cn } from "@/lib/utils";
import { ImageThumb } from "./ImageThumb";
import { MoveButtons } from "./OrderedRows";
import type { LocaleSet } from "./TranslationFields";

/**
 * Searchable product rows of the selected menu / category (the Staff list: image, name, price, state, edit). The
 * draft is bounded, so search runs on the client over every language; rows show what still needs attention.
 */
export function ProductList({ caseId, rows, scopeLabel, categoryNames, query, onQuery, selectedProduct, locales, currency, disabled, problems, images, canReorder, totalProducts, hasCategories, menuIndex, onSelect, onAdd, onAddCategory, onMove }: {
  caseId: string;
  rows: ProductRow[];
  scopeLabel: string;
  /** Category name by position, shown on each row when the list spans categories. */
  categoryNames: string[] | null;
  query: string;
  onQuery: (query: string) => void;
  selectedProduct: { category: number; product: number } | null;
  locales: LocaleSet;
  currency: string | null;
  disabled: boolean;
  problems: MenuProblemIndex;
  images: MenuImagesState;
  canReorder: boolean;
  totalProducts: number;
  hasCategories: boolean;
  menuIndex: number;
  onSelect: (row: ProductRow) => void;
  onAdd: () => void;
  onAddCategory: () => void;
  onMove: (row: ProductRow, to: number) => void;
}) {
  const { t, fmt } = useI18n();
  const searching = query.trim() !== "";
  const atLimit = totalProducts >= MENU_LIMITS.products;

  return (
    <section aria-labelledby="menu-products-title" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 id="menu-products-title" className="text-sm font-semibold text-foreground">{t("onboarding.menu.list.product")}</h3>
          <p className="truncate text-xs text-muted-foreground"><bdi>{scopeLabel}</bdi></p>
        </div>
        {!disabled && hasCategories ? (
          <Button type="button" variant="primary" disabled={atLimit} onClick={onAdd}>
            <IconPlus width={14} height={14} />{t("onboarding.menu.add.product")}
          </Button>
        ) : null}
      </div>
      {atLimit && !disabled ? <p className="text-xs text-muted-foreground">{t("onboarding.menu.limit")}</p> : null}

      {hasCategories && totalProducts > 0 ? (
        <div className="relative">
          <IconSearch width={16} height={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={query} onChange={(event) => onQuery(event.target.value)} className="ps-9"
            aria-label={t("onboarding.menuWorkspace.search.label")} placeholder={t("onboarding.menuWorkspace.search.placeholder")} />
        </div>
      ) : null}
      <p role="status" className="sr-only">{searching ? t("onboarding.menuWorkspace.search.count", { count: fmt.number(rows.length) }) : ""}</p>

      {!hasCategories ? (
        <div className="rounded-lg border border-dashed border-border">
          <EmptyState title={t("onboarding.menuWorkspace.empty.noCategories")}>{t("onboarding.menuWorkspace.empty.noCategoriesHint")}</EmptyState>
          {!disabled ? <div className="flex justify-center pb-6"><Button type="button" variant="primary" onClick={onAddCategory}>{t("onboarding.menu.add.category")}</Button></div> : null}
        </div>
      ) : totalProducts === 0 || (rows.length === 0 && !searching) ? (
        <div className="rounded-lg border border-dashed border-border">
          <EmptyState title={t("onboarding.menuWorkspace.empty.noProducts")}>{t(disabled ? "onboarding.menuWorkspace.empty.readOnly" : "onboarding.menuWorkspace.empty.noProductsHint")}</EmptyState>
          {!disabled ? <div className="flex justify-center pb-6"><Button type="button" variant="primary" onClick={onAdd}>{t("onboarding.menu.add.product")}</Button></div> : null}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border">
          <EmptyState title={t("onboarding.menuWorkspace.search.none")} />
          <div className="flex justify-center pb-6"><Button type="button" onClick={() => onQuery("")}>{t("onboarding.menuWorkspace.search.clear")}</Button></div>
        </div>
      ) : (
        <>
          {!canReorder && !disabled && rows.length > 1 ? (
            <p className="text-xs text-muted-foreground">{t(searching ? "onboarding.menuWorkspace.reorder.searching" : "onboarding.menuWorkspace.reorder.allView")}</p>
          ) : null}
          <ul className="space-y-2">
            {rows.map((row, position) => {
              const product = row.value;
              const name = itemName(product.translations, locales.defaultLocale);
              const selected = selectedProduct?.category === row.category && selectedProduct.product === row.product;
              const count = problems.countWithin(rowPosition(menuIndex, row));
              const price = productPriceLabel(product);
              const missing = locales.enabled.length > 1
                ? localeStatuses(product.translations, locales.defaultLocale, locales.enabled).filter((entry) => entry.state === "missing" || entry.state === "incomplete")
                : [];
              const issue = imageIssue(product.image, images.overview, images.checkedAt);
              return (
                <li key={product.key ?? `${row.category}_${row.product}`} className={cn("flex min-w-0 items-stretch rounded-lg border bg-surface", selected ? "border-primary" : count ? "border-danger/50" : "border-border")}>
                  <button type="button" onClick={() => onSelect(row)} aria-current={selected ? "true" : undefined}
                    className="flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-lg p-2 text-start hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary">
                    <ImageThumb caseId={caseId} image={product.image} size="sm" lazy />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block min-w-0 break-words font-medium text-foreground">
                        {name ? <bdi>{name}</bdi> : <span className="text-muted-foreground">{t("onboarding.menuWorkspace.unnamed")}</span>}
                      </span>
                      {categoryNames ? <span className="block truncate text-xs text-muted-foreground"><bdi>{categoryNames[row.category] || t("onboarding.menu.item.category", { n: fmt.number(row.category + 1) })}</bdi></span> : null}
                      <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                        <bdi dir="ltr">{price.from ? `${price.from}${price.to ? ` – ${price.to}` : ""}${currency ? ` ${currency}` : ""}` : t("onboarding.menuWorkspace.list.noPrice")}</bdi>
                        {product.variants.length ? <span className="text-xs">· {t("onboarding.menuWorkspace.list.sizes", { count: fmt.number(product.variants.length) })}</span> : null}
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {count ? <Badge tone="danger">{t("onboarding.menuWorkspace.problemCount", { count: fmt.number(count) })}</Badge> : null}
                        {issue || problems.fieldsAt(rowPosition(menuIndex, row)).has("image") ? <Badge tone="warning">{t("onboarding.menuWorkspace.list.imageIssue")}</Badge> : null}
                        {missing.length ? <Badge tone="warning">{t("onboarding.menuWorkspace.list.missingLang", { languages: missing.map((entry) => languageName(entry.locale)).join(" · ") })}</Badge> : null}
                      </span>
                    </span>
                  </button>
                  {canReorder && !disabled ? (
                    <div className="flex shrink-0 flex-col justify-center pe-1 sm:flex-row sm:items-center">
                      <MoveButtons index={position} count={rows.length} label={name ?? t("onboarding.menuWorkspace.unnamed")} onMove={(to) => onMove(row, to)} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

const rowPosition = (menu: number, row: ProductRow) => [
  { kind: "menus" as const, index: menu },
  { kind: "categories" as const, index: row.category },
  { kind: "products" as const, index: row.product },
];
