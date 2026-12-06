import type {
  MenuCategoryDraft,
  MenuDraft,
  MenuProductDraft,
  MenuTranslation,
  OnboardingMenuDraft,
} from "./api/onboarding";

/**
 * Pure helpers of the onboarding menu workspace. The workspace edits the same `OnboardingMenuDraft` the API stores and
 * validates; nothing here decides what is valid (limits and rules stay on the server) — it only moves, finds and
 * labels items so the screen can navigate a bounded draft.
 */

/** Limits the draft accepts (mirrors the API's bounds; the server stays authoritative). */
export const MENU_LIMITS = { menus: 10, categories: 80, products: 800, variants: 32, groups: 20, options: 32 } as const;

export function replaceAt<T>(items: readonly T[], index: number, next: T): T[] {
  return items.map((item, i) => (i === index ? next : item));
}

export function removeAt<T>(items: readonly T[], index: number): T[] {
  return items.filter((_, i) => i !== index);
}

/** Moves one item to a new position; an out-of-range or no-op move returns the same array contents. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}

export interface ProductAddress {
  menu: number;
  category: number;
  product: number;
}

export function updateMenu(draft: OnboardingMenuDraft, menu: number, change: (menu: MenuDraft) => MenuDraft): OnboardingMenuDraft {
  const current = draft.menus[menu];
  return current ? { menus: replaceAt(draft.menus, menu, change(current)) } : draft;
}

export function updateCategory(
  draft: OnboardingMenuDraft,
  menu: number,
  category: number,
  change: (category: MenuCategoryDraft) => MenuCategoryDraft,
): OnboardingMenuDraft {
  return updateMenu(draft, menu, (current) => {
    const target = current.categories[category];
    return target ? { ...current, categories: replaceAt(current.categories, category, change(target)) } : current;
  });
}

export function updateProduct(
  draft: OnboardingMenuDraft,
  at: ProductAddress,
  change: (product: MenuProductDraft) => MenuProductDraft,
): OnboardingMenuDraft {
  return updateCategory(draft, at.menu, at.category, (current) => {
    const target = current.products[at.product];
    return target ? { ...current, products: replaceAt(current.products, at.product, change(target)) } : current;
  });
}

/** The name shown for an item: the default language first, else any language that has text. */
export function itemName(translations: readonly MenuTranslation[], defaultLocale: string): string | null {
  const text = (locale?: string) =>
    translations.find((entry) => (locale === undefined || entry.locale === locale) && entry.name.trim())?.name.trim();
  return text(defaultLocale) ?? text() ?? null;
}

/** Default language first, then the restaurant's other languages, without duplicates. */
export function caseLocales(restaurant: { defaultLocale: string | null; additionalLocales: readonly string[] }): { defaultLocale: string; enabled: string[] } {
  const defaultLocale = restaurant.defaultLocale ?? "ar";
  return { defaultLocale, enabled: Array.from(new Set([defaultLocale, ...restaurant.additionalLocales])) };
}

export type LocaleState = "complete" | "missing" | "incomplete";

export interface LocaleStatus {
  locale: string;
  /** The restaurant's required language. */
  required: boolean;
  state: LocaleState;
}

/**
 * Per-language completeness for the restaurant's enabled languages. Text in another language stays in the draft
 * untouched. A missing default-language name must be entered explicitly; no other language is copied automatically.
 */
export function localeStatuses(translations: readonly MenuTranslation[], defaultLocale: string, enabled: readonly string[]): LocaleStatus[] {
  return enabled.map((locale) => {
    const entry = translations.find((candidate) => candidate.locale === locale);
    const hasName = Boolean(entry?.name.trim());
    const hasDescription = Boolean(entry?.description?.trim());
    const required = locale === defaultLocale;
    const state: LocaleState = hasName ? "complete" : hasDescription ? "incomplete" : "missing";
    return { locale, required, state };
  });
}

/**
 * Sets one language's text. A language that ends up with neither a name nor a description is removed instead of being
 * stored empty (an empty entry is a validation problem, an absent one is simply "not translated"). The default language
 * entry is always kept so the field never disappears.
 */
export function setTranslation(
  translations: readonly MenuTranslation[],
  locale: string,
  patch: Partial<Pick<MenuTranslation, "name" | "description">>,
  defaultLocale: string,
): MenuTranslation[] {
  const current = translations.find((entry) => entry.locale === locale);
  const merged: MenuTranslation = { locale, name: "", ...current, ...patch };
  if (merged.description !== undefined && merged.description === "") delete merged.description;
  const empty = !merged.name.trim() && !merged.description?.trim();
  if (empty && locale !== defaultLocale) return translations.filter((entry) => entry.locale !== locale);
  return current
    ? translations.map((entry) => (entry === current ? merged : entry))
    : [...translations, merged];
}

const DIACRITICS = /[\u064B-\u065F\u0670\u0640]/g;

/** Search folding: case, Latin accents, Arabic diacritics/tatweel and the common alef / yeh variants. */
export function foldSearchText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036F]/g, "")
    .replace(DIACRITICS, "")
    .replace(/[\u0622\u0623\u0625]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .toLowerCase()
    .trim();
}

export interface ProductRow {
  category: number;
  product: number;
  value: MenuProductDraft;
}

/** Products of one menu in category order, optionally narrowed to one category and a search over every language. */
export function listProducts(menu: MenuDraft | undefined, scope: { category: number | null; query: string }): ProductRow[] {
  if (!menu) return [];
  const needle = foldSearchText(scope.query);
  const rows: ProductRow[] = [];
  menu.categories.forEach((category, categoryIndex) => {
    if (scope.category !== null && scope.category !== categoryIndex) return;
    category.products.forEach((value, productIndex) => {
      if (needle && !productMatches(value, needle)) return;
      rows.push({ category: categoryIndex, product: productIndex, value });
    });
  });
  return rows;
}

function productMatches(product: MenuProductDraft, needle: string): boolean {
  const texts: string[] = [product.price];
  for (const entry of product.translations) texts.push(entry.name, entry.description ?? "");
  for (const variant of product.variants) for (const entry of variant.translations) texts.push(entry.name);
  return texts.some((text) => foldSearchText(text).includes(needle));
}

/** A price as the draft stores it, shown for display only (never used to calculate). */
export const displayPrice = (price: string): string => (price.trim() === "" ? "—" : price.trim());

/** Lowest–highest of the sizes (strings compared as decimals only to pick which to show, never to add or total). */
export function productPriceLabel(product: MenuProductDraft): { from: string | null; to: string | null } {
  const prices = (product.variants.length ? product.variants.map((variant) => variant.price) : [product.price])
    .map((price) => price.trim())
    .filter((price) => price !== "" && Number.isFinite(Number(price)));
  if (!prices.length) return { from: null, to: null };
  const sorted = [...prices].sort((a, b) => Number(a) - Number(b));
  const from = sorted[0] as string;
  const to = sorted[sorted.length - 1] as string;
  return { from, to: to === from ? null : to };
}

/**
 * The key of every menu / category / product by position. Items carry a server-issued `key` (the server derives
 * `m<i>`, `c<i>_<j>`, `p<i>_<j>_<k>` for drafts that predate keys); the same derivation is the fallback here so a
 * draft without keys still navigates.
 */
export interface DraftKeys {
  menus: string[];
  categories: string[][];
  products: string[][][];
}

export function draftKeys(draft: OnboardingMenuDraft): DraftKeys {
  return {
    menus: draft.menus.map((menu, m) => menu.key ?? `m${m}`),
    categories: draft.menus.map((menu, m) => menu.categories.map((category, c) => category.key ?? `c${m}_${c}`)),
    products: draft.menus.map((menu, m) =>
      menu.categories.map((category, c) => category.products.map((product, p) => product.key ?? `p${m}_${c}_${p}`))),
  };
}

/** The workspace's selection by key (stable across reordering and removal; the draft has no other item identity). */
export interface Selection {
  menu: string | null;
  /** `null` = every product of the menu. */
  category: string | null;
  product: string | null;
}

export const EMPTY_SELECTION: Selection = { menu: null, category: null, product: null };

export interface ResolvedSelection {
  menu: number;
  category: number | null;
  product: ProductAddress | null;
}

/** Positions of the selected keys; a key that no longer exists falls back (menu → first, category → all, product → none). */
export function resolveSelection(draft: OnboardingMenuDraft, selection: Selection): ResolvedSelection {
  const keys = draftKeys(draft);
  const found = keys.menus.indexOf(selection.menu ?? "");
  const menu = found >= 0 ? found : 0;
  const categoryKeys = keys.categories[menu] ?? [];
  const categoryAt = selection.category === null ? -1 : categoryKeys.indexOf(selection.category);
  let product: ProductAddress | null = null;
  if (selection.product !== null) {
    categoryKeys.forEach((_, c) => {
      const p = (keys.products[menu]?.[c] ?? []).indexOf(selection.product as string);
      if (p >= 0) product = { menu, category: c, product: p };
    });
  }
  return { menu, category: categoryAt >= 0 ? categoryAt : null, product };
}

/** A language's own name (`العربية`, `English`); the code itself when the runtime does not know it. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}
