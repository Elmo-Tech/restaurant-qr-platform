import type { Category, Product } from './types';

/**
 * Phase 6A-10 PR 2 (DEC-079): the pure rules of the optional Product Navigator -- which products it lists, in which
 * order, how search and the Category filter narrow them, and what "previous / next" means. No React, no network:
 * everything here works on the catalogue the Product editor has already loaded (`menus`, `categories`, `products`),
 * so opening the navigator never reads anything.
 *
 * Scope: the Menu of the product being edited (the Guest menu and the Menu workspace are per Menu, and the editor's
 * Suggestions section already works the same way). Order: Category order, then product order, then name -- the same
 * order the Menu workspace shows. Previous / next walk the current product's own Category in that order and stop at its
 * ends (no wrap-around), so the control always means "the product before / after this one in its Category".
 */

export interface NavigatorCatalogue {
  /** The Menu the current product belongs to. */
  menuId: string;
  /** That Menu's Categories, in Menu order. */
  categories: Category[];
  /** Every product of those Categories, in Menu order (Category, then displayOrder, then name). */
  products: Product[];
}

export interface NavigatorFilters {
  search: string;
  /** A Category id of the scoped Menu, or `ALL`. */
  categoryId: string;
}

export const NAVIGATOR_ALL_CATEGORIES = 'ALL';

export interface NavigatorGroup {
  category: Category;
  products: Product[];
}

export interface NavigatorSiblings {
  previous: Product | null;
  next: Product | null;
  /** 1-based position of the current product inside its Category, and that Category's product count. */
  position: number;
  total: number;
  category: Category;
}

const byOrderThenName = <T extends { displayOrder: number; id: string }>(
  name: (item: T) => string,
) => (a: T, b: T) =>
  a.displayOrder - b.displayOrder || name(a).localeCompare(name(b)) || a.id.localeCompare(b.id);

/**
 * The navigator's catalogue for `current`, or null when it cannot be built (no current product, or its Category is not
 * in the loaded catalogue). `current` is the editor's own, freshest copy of the product: it replaces the catalogue row
 * with the same id, so a name, Category or availability saved in this editor shows in the list at once, even though the
 * catalogue itself was read when the page opened.
 */
export function scopeCatalogue(input: {
  categories: readonly Category[];
  products: readonly Product[];
  current: Product | null;
}): NavigatorCatalogue | null {
  const { current } = input;
  if (!current) return null;
  const currentCategory = input.categories.find((category) => category.id === current.categoryId);
  if (!currentCategory) return null;
  const menuId = currentCategory.menuId;

  const categories = input.categories
    .filter((category) => category.menuId === menuId)
    .sort(byOrderThenName((category: Category) => category.translation.name));
  const categoryRank = new Map(categories.map((category, index) => [category.id, index]));

  const merged = input.products.some((candidate) => candidate.id === current.id)
    ? input.products.map((candidate) => (candidate.id === current.id ? current : candidate))
    : [...input.products, current];
  const products = merged
    .filter((candidate) => categoryRank.has(candidate.categoryId))
    .sort(
      (a, b) =>
        (categoryRank.get(a.categoryId) ?? 0) - (categoryRank.get(b.categoryId) ?? 0) ||
        byOrderThenName((product: Product) => product.translation.name)(a, b),
    );
  return { menuId, categories, products };
}

/**
 * Search text as compared: Unicode-compatible, case-insensitive, and (for Arabic) blind to diacritics, tatweel and the
 * alef / yaa / taa-marbuta spellings that people type interchangeably.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every word typed must appear in the product's name or description (order does not matter). */
export function matchesNavigatorSearch(product: Product, search: string): boolean {
  const query = normalizeSearch(search);
  if (query === '') return true;
  const haystack = normalizeSearch(`${product.translation.name} ${product.translation.description ?? ''}`);
  return query.split(' ').every((word) => haystack.includes(word));
}

export function hasActiveNavigatorFilters(filters: NavigatorFilters): boolean {
  return normalizeSearch(filters.search) !== '' || filters.categoryId !== NAVIGATOR_ALL_CATEGORIES;
}

/** The products matching `filters`, grouped by Category (empty Categories are left out). */
export function filterNavigator(catalogue: NavigatorCatalogue, filters: NavigatorFilters): NavigatorGroup[] {
  const groups: NavigatorGroup[] = [];
  for (const category of catalogue.categories) {
    if (filters.categoryId !== NAVIGATOR_ALL_CATEGORIES && filters.categoryId !== category.id) continue;
    const products = catalogue.products.filter(
      (product) => product.categoryId === category.id && matchesNavigatorSearch(product, filters.search),
    );
    if (products.length > 0) groups.push({ category, products });
  }
  return groups;
}

/** Previous / next product of `currentId` inside its own Category, or null when it is not in the catalogue. */
export function navigatorSiblings(catalogue: NavigatorCatalogue, currentId: string): NavigatorSiblings | null {
  const current = catalogue.products.find((product) => product.id === currentId);
  if (!current) return null;
  const category = catalogue.categories.find((candidate) => candidate.id === current.categoryId);
  if (!category) return null;
  const inCategory = catalogue.products.filter((product) => product.categoryId === category.id);
  const index = inCategory.findIndex((product) => product.id === currentId);
  return {
    previous: index > 0 ? inCategory[index - 1] : null,
    next: index >= 0 && index < inCategory.length - 1 ? inCategory[index + 1] : null,
    position: index + 1,
    total: inCategory.length,
    category,
  };
}

/** Number of products per Category of the scoped Menu (for the filter's option labels). */
export function categoryProductCounts(catalogue: NavigatorCatalogue): Map<string, number> {
  const counts = new Map<string, number>();
  for (const product of catalogue.products) counts.set(product.categoryId, (counts.get(product.categoryId) ?? 0) + 1);
  return counts;
}
