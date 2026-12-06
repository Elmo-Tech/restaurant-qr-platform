import { ALL_PRODUCTS } from './all-products.ts';
import type { ListFilters } from './daily-operations';

/**
 * Phase 6A-4: the Menu workspace's context in the URL, so that a reload, a bookmark, the Product editor's "Back to
 * Menu" link and the post-create landing all return to where the user was. Pure rules, no React, no network.
 *
 * Contract (documented in `docs/03-ui-ux/wayta-approved/evidence/menu-6a-4/CONTEXT_URL_CONTRACT.md`):
 *
 *   /staff/restaurants/<restaurantId>/menu?menu=<id>&category=<id|all>&q=<text>&status=<ACTIVE|INACTIVE>&availability=<AVAILABLE|SOLD_OUT>
 *
 * - `menu`          the selected Menu.
 * - `category`      a Category of that Menu, or the literal `all` for the "All products" view.
 * - `q`             the product search text (trimmed, at most 100 characters).
 * - `status`        the visibility filter; absent means "all statuses".
 * - `availability`  the availability filter; absent means "all availability".
 * - Defaults are never written: an absent parameter is the default, so a plain `/menu` URL means "primary Menu, All
 *   products, no filters" exactly as before this contract existed.
 *
 * Every value is an untrusted ENTRY HINT. It selects something only when it is syntactically safe, appears exactly
 * once, and matches what the signed-in Membership's own API calls returned (`resolveMenuContext` for a full
 * catalogue; the workspace applies the same rules while it loads Menus and Categories one level at a time). A
 * malformed, repeated, unknown, deleted or mismatched value is ignored and falls back to the normal default. The
 * Backend still authorizes every request; nothing here grants access.
 *
 * Legacy: the pre-6A-4 menu page accepted `?menuId=&categoryId=`. The menu page keeps reading those (`legacy: true`)
 * when the new parameter is absent. The Product editor never does: its own `categoryId` means "default Category of
 * the product", not a return context.
 */

/** The URL token of the "All products" view (the in-memory sentinel `ALL_PRODUCTS` is never put in a URL). */
export const CATEGORY_ALL_TOKEN = 'all';

export const NO_FILTERS: ListFilters = { search: '', status: 'ALL', availability: 'ALL' };

export interface MenuContext {
  menuId: string | null;
  /** A Category id, `ALL_PRODUCTS`, or null (no Category chosen). Only meaningful together with `menuId`. */
  categoryId: string | null;
  filters: ListFilters;
}

export const EMPTY_MENU_CONTEXT: MenuContext = { menuId: null, categoryId: null, filters: NO_FILTERS };

/** What `URLSearchParams` and Next's `ReadonlyURLSearchParams` both offer. */
export interface QueryReader {
  getAll(name: string): string[];
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_SEARCH_LENGTH = 100;

/** The parameters this contract owns on the menu page. */
const MANAGED_KEYS = ['menu', 'category', 'q', 'status', 'availability'] as const;
const LEGACY_KEYS = ['menuId', 'categoryId'] as const;

/** Exactly one non-empty value, or null (absent, empty and repeated are all "no usable value"). */
function single(reader: QueryReader, name: string): string | null {
  const values = reader.getAll(name);
  return values.length === 1 && values[0] !== '' ? values[0] : null;
}

function readId(reader: QueryReader, name: string): string | null {
  const value = single(reader, name);
  return value !== null && ID_PATTERN.test(value) ? value : null;
}

/** Control characters (including newlines) have no place in a search box; the rest is kept as typed. */
function cleanSearch(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_SEARCH_LENGTH).trim();
}

/**
 * The syntactically valid context of a query string. Nothing here knows the catalogue, so ids are still unverified.
 * A new-style parameter that is PRESENT but unusable is not rescued by its legacy twin: the new name wins.
 */
export function parseMenuContext(reader: QueryReader, { legacy }: { legacy: boolean }): MenuContext {
  const hasNew = (name: string) => reader.getAll(name).length > 0;

  const menuId = hasNew('menu') || !legacy ? readId(reader, 'menu') : readId(reader, 'menuId');

  let categoryId: string | null;
  if (hasNew('category') || !legacy) {
    const value = single(reader, 'category');
    categoryId = value === CATEGORY_ALL_TOKEN ? ALL_PRODUCTS : readId(reader, 'category');
  } else {
    categoryId = readId(reader, 'categoryId');
  }

  const statusValue = single(reader, 'status');
  const availabilityValue = single(reader, 'availability');
  const q = single(reader, 'q');
  return {
    menuId,
    // A Category belongs to a Menu: without a usable Menu the Category hint means nothing.
    categoryId: menuId === null ? null : categoryId,
    filters: {
      search: q === null ? '' : cleanSearch(q),
      status: statusValue === 'ACTIVE' || statusValue === 'INACTIVE' ? statusValue : 'ALL',
      availability: availabilityValue === 'AVAILABLE' || availabilityValue === 'SOLD_OUT' ? availabilityValue : 'ALL',
    },
  };
}

export interface MenuCatalogue {
  menus: readonly { id: string }[];
  categories: readonly { id: string; menuId: string }[];
}

/**
 * `context` checked against a fully loaded catalogue: an unknown Menu is dropped together with its Category; a
 * Category that does not exist (deleted) or belongs to a different Menu (incompatible) is dropped on its own; the
 * "All products" view only needs a valid Menu. Filters have no identifiers and pass through.
 */
export function resolveMenuContext(context: MenuContext, catalogue: MenuCatalogue): MenuContext {
  const menuId =
    context.menuId !== null && catalogue.menus.some((menu) => menu.id === context.menuId) ? context.menuId : null;
  if (menuId === null) return { menuId: null, categoryId: null, filters: context.filters };
  const wanted = context.categoryId;
  const categoryId =
    wanted === ALL_PRODUCTS ||
    (wanted !== null && catalogue.categories.some((category) => category.id === wanted && category.menuId === menuId))
      ? wanted
      : null;
  return { menuId, categoryId, filters: context.filters };
}

/** The canonical query (no leading `?`): fixed order, defaults omitted, a Category only together with its Menu. */
export function menuContextQuery(context: MenuContext): string {
  const params = new URLSearchParams();
  if (context.menuId !== null) {
    params.set('menu', context.menuId);
    if (context.categoryId !== null) {
      params.set('category', context.categoryId === ALL_PRODUCTS ? CATEGORY_ALL_TOKEN : context.categoryId);
    }
  }
  const search = cleanSearch(context.filters.search);
  if (search !== '') params.set('q', search);
  if (context.filters.status !== 'ALL') params.set('status', context.filters.status);
  if (context.filters.availability !== 'ALL') params.set('availability', context.filters.availability);
  return params.toString();
}

/** `path` plus its own `extra` parameters and the context, e.g. a Product editor URL that remembers where to return. */
export function withMenuContext(path: string, context: MenuContext, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams(extra);
  const query = [params.toString(), menuContextQuery(context)].filter((part) => part !== '').join('&');
  return query === '' ? path : `${path}?${query}`;
}

/** The menu page URL that restores `context`. */
export function menuPageHref(restaurantId: string, context: MenuContext): string {
  return withMenuContext(`/staff/restaurants/${restaurantId}/menu`, context);
}

/**
 * The menu page's current query string with only the parameters this contract owns (and the legacy pair) replaced by
 * `context`; anything else in it is kept. Returns the new query WITHOUT a leading `?` (possibly empty).
 */
export function replaceMenuContextInSearch(currentSearch: string, context: MenuContext): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of [...MANAGED_KEYS, ...LEGACY_KEYS]) params.delete(key);
  return [params.toString(), menuContextQuery(context)].filter((part) => part !== '').join('&');
}
