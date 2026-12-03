"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, CardHeader } from "@/components/ui";
import type { MenuProductDraft, OnboardingMenuDraft, RestaurantDraft } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { newDraftKey } from "@/lib/onboarding-menu-images";
import { buildMenuProblemIndex } from "@/lib/onboarding-menu-problems";
import {
  caseLocales, draftKeys, EMPTY_SELECTION, itemName, listProducts, moveItem, removeAt, resolveSelection,
  updateCategory, updateMenu, updateProduct, type ProductRow, type Selection,
} from "@/lib/onboarding-menu-workspace";
import { menuCounts } from "@/lib/onboarding-menu";
import { useMenuImages } from "@/lib/use-menu-images";
import { cn } from "@/lib/utils";
import { CollectionEditor } from "./CollectionEditor";
import { MenuNav } from "./MenuNav";
import { MenuProblemsPanel } from "./MenuProblemsPanel";
import { ProductEditor } from "./ProductEditor";
import { ProductList } from "./ProductList";

type Edit = "menu" | "category" | "product" | null;

/**
 * The onboarding menu workspace: menus and categories on top, the searchable product list, and the editor of the
 * selected item (beside the list on a wide screen, instead of it on a phone). It edits the same `OnboardingMenuDraft`
 * the API stores and validates — the limits and problems shown come from the API; nothing here re-implements them.
 * Items are addressed by their draft `key`, so reordering, moving and removing never changes what is selected.
 */
export function MenuWorkspace({ caseId, draft, restaurant, disabled, imagesEnabled, revision, problems, saving, dirty, onChange }: {
  caseId: string;
  draft: OnboardingMenuDraft;
  restaurant: RestaurantDraft;
  disabled: boolean;
  /** Staged images and the food library need an editable REAL / TRIAL case. */
  imagesEnabled: boolean;
  revision: number;
  /** Problem paths to show: the server's for the saved draft, or the ones that refused the last save. */
  problems: string[];
  saving: boolean;
  dirty: boolean;
  onChange: (draft: OnboardingMenuDraft, confirmImageReplacements?: string[]) => void;
}) {
  const { t, fmt } = useI18n();
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [edit, setEdit] = useState<Edit>(null);
  const [query, setQuery] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const images = useMenuImages(caseId, imagesEnabled, revision);
  const { defaultLocale, enabled } = caseLocales(restaurant);
  const enabledKey = enabled.join("|");
  const locales = useMemo(() => ({ defaultLocale, enabled: enabledKey.split("|") }), [defaultLocale, enabledKey]);
  const currency = restaurant.currencyCode;

  const keys = draftKeys(draft);
  const resolved = resolveSelection(draft, selection);
  const menu = draft.menus[resolved.menu];
  const problemIndex = useMemo(() => buildMenuProblemIndex(problems), [problems]);
  const counts = menuCounts(draft);
  const category = menu && resolved.category !== null ? menu.categories[resolved.category] : undefined;
  const product = resolved.product && menu ? menu.categories[resolved.product.category]?.products[resolved.product.product] : undefined;
  const panel: Edit = edit === "product" && product ? "product" : edit === "category" && category ? "category" : edit === "menu" && menu ? "menu" : null;

  // Move focus into the editor when it opens (it replaces the list on a phone) — not on first render.
  useEffect(() => {
    if (!opened.current) { opened.current = true; return; }
    if (panel) panelRef.current?.focus();
  }, [panel, selection.product, selection.category, selection.menu]);

  const blankText = () => ({ translations: [{ locale: defaultLocale, name: "" }] });
  const select = (next: Partial<Selection>, to: Edit = null) => {
    setSelection((current) => ({ ...current, ...next }));
    setEdit(to);
  };
  const categoryKey = resolved.category !== null ? keys.categories[resolved.menu]?.[resolved.category] ?? null : null;

  function addMenu() {
    const key = newDraftKey("m");
    onChange({ menus: [...draft.menus, { key, ...blankText(), categories: [] }] });
    setSelection({ menu: key, category: null, product: null });
    setEdit("menu");
    setQuery("");
  }

  function addCategory() {
    if (!menu) return;
    const key = newDraftKey("c");
    onChange(updateMenu(draft, resolved.menu, (current) => ({ ...current, categories: [...current.categories, { key, ...blankText(), products: [] }] })));
    select({ category: key, product: null }, "category");
  }

  function addProduct() {
    if (!menu || !menu.categories.length) return;
    const target = resolved.category ?? 0;
    const key = newDraftKey("p");
    const created: MenuProductDraft = { key, ...blankText(), price: "", variants: [], modifierGroups: [] };
    onChange(updateCategory(draft, resolved.menu, target, (current) => ({ ...current, products: [...current.products, created] })));
    select({ product: key }, "product");
  }

  const productKeyAt = (address: { category: number; product: number }) => keys.products[resolved.menu]?.[address.category]?.[address.product] ?? "";

  function moveProductToCategory(to: number) {
    const from = resolved.product;
    if (!from || !menu || from.category === to || !product) return;
    const moved = product;
    const next = updateMenu(draft, resolved.menu, (current) => ({
      ...current,
      categories: current.categories.map((entry, index) =>
        index === from.category ? { ...entry, products: removeAt(entry.products, from.product) }
          : index === to ? { ...entry, products: [...entry.products, moved] } : entry),
    }));
    onChange(next);
    // A product moved out of the category being viewed would vanish from the list: follow it.
    if (resolved.category !== null) setSelection((current) => ({ ...current, category: keys.categories[resolved.menu]?.[to] ?? null }));
  }

  const rows: ProductRow[] = listProducts(menu, { category: resolved.category, query });
  const scopeCategoryName = category ? itemName(category.translations, defaultLocale) : null;
  const menuName = menu ? itemName(menu.translations, defaultLocale) : null;
  const scopeLabel = [scopeCategoryName ?? (category ? t("onboarding.menu.item.category", { n: fmt.number((resolved.category ?? 0) + 1) }) : t("onboarding.menuWorkspace.nav.all")), menuName]
    .filter(Boolean).join(" · ");
  const canReorder = !disabled && resolved.category !== null && query.trim() === "";
  const categoryNames = menu ? menu.categories.map((entry) => itemName(entry.translations, defaultLocale) ?? "") : [];
  const saveText = saving ? t("onboarding.save.saving") : dirty ? t("onboarding.save.dirty") : null;

  const editor = (() => {
    if (!menu) return null;
    if (panel === "product" && product && resolved.product) {
      return (
        <ProductEditor key={productKeyAt(resolved.product)} caseId={caseId} product={product} address={resolved.product} locales={locales} currency={currency} disabled={disabled}
          problems={problemIndex} images={images} categories={categoryNames.map((name, index) => ({ index, name }))}
          onChange={(next, replaced) => onChange(updateProduct(draft, resolved.product!, () => next), replaced ? [productKeyAt(resolved.product!)] : undefined)}
          onMoveToCategory={moveProductToCategory}
          onRemove={() => {
            onChange(updateCategory(draft, resolved.menu, resolved.product!.category, (current) => ({ ...current, products: removeAt(current.products, resolved.product!.product) })));
            select({ product: null });
          }}
          onBack={() => select({ product: null })} />
      );
    }
    if (panel === "category" && category && resolved.category !== null) {
      const at = resolved.category;
      return (
        <CollectionEditor key={categoryKey} kind="category" caseId={caseId} translations={category.translations} image={category.image ?? null}
          position={[{ kind: "menus", index: resolved.menu }, { kind: "categories", index: at }]} locales={locales} disabled={disabled}
          problems={problemIndex} images={images} index={at} count={menu.categories.length}
          onTranslations={(translations) => onChange(updateCategory(draft, resolved.menu, at, (current) => ({ ...current, translations })))}
          onImage={(image, replaced) => onChange(updateCategory(draft, resolved.menu, at, (current) => ({ ...current, image })), replaced && categoryKey ? [categoryKey] : undefined)}
          onMove={(to) => onChange(updateMenu(draft, resolved.menu, (current) => ({ ...current, categories: moveItem(current.categories, at, to) })))}
          onRemove={() => {
            onChange(updateMenu(draft, resolved.menu, (current) => ({ ...current, categories: removeAt(current.categories, at) })));
            select({ category: null, product: null });
          }}
          onBack={() => select({})} />
      );
    }
    if (panel === "menu") {
      return (
        <CollectionEditor key={keys.menus[resolved.menu]} kind="menu" caseId={caseId} translations={menu.translations} image={null} position={[{ kind: "menus", index: resolved.menu }]}
          locales={locales} disabled={disabled} problems={problemIndex} images={images} index={resolved.menu} count={draft.menus.length}
          onTranslations={(translations) => onChange(updateMenu(draft, resolved.menu, (current) => ({ ...current, translations })))}
          onImage={() => undefined}
          onMove={(to) => onChange({ menus: moveItem(draft.menus, resolved.menu, to) })}
          onRemove={() => {
            onChange({ menus: removeAt(draft.menus, resolved.menu) });
            setSelection(EMPTY_SELECTION);
            setEdit(null);
          }}
          onBack={() => select({})} />
      );
    }
    return null;
  })();

  return (
    <Card>
      <CardHeader title={t("onboarding.menu.editor")} description={t("onboarding.menuWorkspace.hint")}
        action={saveText ? <span role="status" className="shrink-0 text-xs text-muted-foreground">{saveText}</span> : undefined} />
      <div className="@container min-w-0 space-y-4 p-3 sm:p-5">
        <p className="text-xs text-muted-foreground">
          {t("onboarding.menuWorkspace.counts", { menus: fmt.number(counts.menus), categories: fmt.number(counts.categories), products: fmt.number(counts.products) })}
        </p>
        <MenuProblemsPanel problems={problems} draft={draft} defaultLocale={defaultLocale}
          onGo={(target) => {
            const m = draft.menus[target.menu];
            if (!m) return;
            const c = target.category !== null ? m.categories[target.category] : undefined;
            const p = c && target.product !== null ? c.products[target.product] : undefined;
            setQuery("");
            setSelection({
              menu: keys.menus[target.menu] ?? null,
              category: c ? keys.categories[target.menu]?.[target.category as number] ?? null : null,
              product: p ? keys.products[target.menu]?.[target.category as number]?.[target.product as number] ?? null : null,
            });
            setEdit(p ? "product" : c ? "category" : "menu");
          }} />

        {draft.menus.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center">
            <p className="text-sm font-medium">{t("onboarding.menuWorkspace.empty.noMenus")}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">{t(disabled ? "onboarding.menuWorkspace.empty.readOnly" : "onboarding.menuWorkspace.empty.noMenusHint")}</p>
            {!disabled ? <Button type="button" variant="primary" className="mt-4" onClick={addMenu}>{t("onboarding.menu.add.menu")}</Button> : null}
          </div>
        ) : (
          <>
            <div className={cn(panel && "hidden @3xl:block")}>
              <MenuNav draft={draft} resolved={resolved} defaultLocale={defaultLocale} problems={problemIndex} disabled={disabled} totalCategories={counts.categories}
                onSelectMenu={(index) => { setQuery(""); select({ menu: keys.menus[index] ?? null, category: null, product: null }); }}
                onSelectCategory={(index) => { setQuery(""); select({ category: index === null ? null : keys.categories[resolved.menu]?.[index] ?? null, product: null }); }}
                onEditMenu={() => setEdit("menu")} onEditCategory={() => setEdit("category")} onAddMenu={addMenu} onAddCategory={addCategory} />
            </div>
            <div className={cn("grid min-w-0 items-start gap-4", panel && "@3xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]")}>
              <div className={cn("min-w-0", panel && "hidden @3xl:block")}>
                <ProductList caseId={caseId} rows={rows} scopeLabel={scopeLabel} categoryNames={resolved.category === null ? categoryNames : null}
                  query={query} onQuery={setQuery} selectedProduct={resolved.product} locales={locales} currency={currency} disabled={disabled}
                  problems={problemIndex} images={images} canReorder={canReorder} totalProducts={counts.products} hasCategories={(menu?.categories.length ?? 0) > 0}
                  menuIndex={resolved.menu}
                  onSelect={(row) => select({ product: productKeyAt(row) }, "product")}
                  onAdd={addProduct} onAddCategory={addCategory}
                  onMove={(row, to) => onChange(updateCategory(draft, resolved.menu, row.category, (current) => ({ ...current, products: moveItem(current.products, row.product, to) })))} />
              </div>
              {editor ? (
                <div ref={panelRef} tabIndex={-1} role="region" aria-label={t("onboarding.menuWorkspace.editorRegion")}
                  className="min-w-0 rounded-lg border border-border p-3 outline-none sm:p-4">
                  {editor}
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
