'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import Link from 'next/link';
import { OpenGuestMenuButton } from '../../../../../components/menu/OpenGuestMenuButton';
import { MenuSectionTabs } from './MenuSectionTabs';
import * as menuApi from '../../../../../lib/menu/api';
import * as settingsApi from '../../../../../lib/settings/api';
import type { Category, Menu, Product, ProductAvailability } from '../../../../../lib/menu/types';
import { ApiError } from '../../../../../lib/api/errors';
import { ALL_PRODUCTS } from '../../../../../lib/menu/all-products';
import {
  categoryReorderScope,
  classifyReorderFailure,
  createReorderCoordinator,
  menuReorderScope,
  type ReorderScope,
} from '../../../../../lib/menu/reorder-coordinator';
import type { ListFilters } from '../../../../../lib/menu/daily-operations';
import {
  NO_FILTERS,
  parseMenuContext,
  replaceMenuContextInSearch,
  type MenuContext,
} from '../../../../../lib/menu/menu-context-url';
import type { RestaurantLocalesResponse } from '../../../../../lib/settings/types';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';
import { MenuHubBackLink } from '../../../../../components/staff/MenuHubBackLink';
import { PageHeader } from '../../../../../components/ui/PageHeader';
import { MenuContextBar } from './MenuContextBar';
import { CategoryNavigation } from './CategoryNavigation';
import { ProductList } from './ProductList';
import { StartFreshMenuAction } from './StartFreshMenuAction';

export interface MenuWorkspaceProps {
  restaurantId: string;
  restaurantName: string;
  currencyCode: string;
  /** `menu.manage` AND `allBranches === true` (Section 5). */
  canManage: boolean;
  /** The platform turned Menu Import on for this Restaurant (DEC-057); without it the entry is not shown. */
  canImportMenu: boolean;
  /** The package includes Offers (DEC-069): the "Offers" tab is shown. */
  offersEnabled?: boolean;
  promotionsEnabled?: boolean;
  /** `menu.manage` alone, regardless of Branch scope -- used only for the explanatory read-only note (Section 24). */
  hasMenuManagePermission: boolean;
}

/** How long the URL waits after the last change before it is rewritten (typing in the search box is one change per key). */
const URL_SYNC_DELAY_MS = 250;

function pickInitialMenuId(menus: Menu[]): string | null {
  const primary = menus.find((menu) => menu.isPrimary);
  return primary ? primary.id : (menus[0]?.id ?? null);
}

/**
 * Top-level Menu Management workspace (Batch H, Section 8/9; corrected in
 * the targeted fix, Section 1). Owns all Menu/Category/Product state and
 * every fetch; panels call the mutation functions in `lib/menu/api.ts`
 * directly and report back through the callbacks passed here. No global
 * state/cache framework -- local React state only.
 *
 * Race safety (Section 1/1A/1B): `selectMenu`/`selectCategory` are the ONLY
 * two places that ever change `selectedMenuId`/`selectedCategoryId`. Every
 * caller -- direct User click, initial selection after Menus load,
 * post-Create selection, fallback selection after any refetch, and Category
 * move -- goes through one of these two functions, so the
 * clear-then-load-then-guard sequence below can never be bypassed. Each
 * function synchronously (within one React event/callback, batched into one
 * render) invalidates any in-flight load for that level and the level(s)
 * beneath it, clears the now-stale state, and only then starts the new
 * fetch -- so a User can never see a one-frame flash of the previous
 * Menu/Category's Categories/Products.
 *
 * `*RequestRef` counters + `selected*IdRef` (mirroring the state
 * synchronously, since a memoized `useCallback` would otherwise close over a
 * stale `selectedMenuId`/`selectedCategoryId`) are the explicit stale-
 * response guard Section 1B requires: a response is applied only if its own
 * request is still the latest one requested for that level AND its
 * `menuId`/`categoryId` still matches what is actually selected right now.
 * This does not depend on request timing/ordering at all -- an old request
 * that happens to resolve after a newer one is simply dropped.
 */
export function MenuWorkspace({
  restaurantId,
  currencyCode,
  canManage,
  canImportMenu,
  offersEnabled = false,
  promotionsEnabled = false,
  hasMenuManagePermission,
}: MenuWorkspaceProps) {
  const { t } = useStaffI18n();

  // Phase 6A-4: the context the URL carried when this page opened -- read ONCE, never followed afterwards (the URL
  // is a mirror of the state below, not a second source of it, so the two can never loop). An entry hint only:
  // every id is checked against the Menus / Categories this Membership's own API calls return.
  const searchParams = useSearchParams();
  const [initialContext] = useState<MenuContext>(() => parseMenuContext(searchParams, { legacy: true }));
  // The search text and both filters of the Product list. Owned here (not by the list, which remounts per Category)
  // so the URL can mirror them; a different Menu or Category resets them, exactly as the keyed list used to.
  const [filters, setFilters] = useState<ListFilters>(initialContext.filters);
  // True from mount until the first Category load has applied the context from the URL (or the user acts first): while
  // true, the Menu / Category selections that restore the context must not reset the restored filters.
  const restorePendingRef = useRef(true);
  const [menus, setMenus] = useState<Menu[] | null>(null);
  const [menusError, setMenusError] = useState<string | null>(null);
  const [selectedMenuId, setSelectedMenuId] = useState<string | null>(null);

  const [categories, setCategories] = useState<Category[] | null>(null);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    null,
  );

  const [products, setProducts] = useState<Product[] | null>(null);
  const [productsError, setProductsError] = useState<string | null>(null);
  // Phase 6A-7: the Restaurant's Product catalogue -- ONE read that serves the rail's per-Category counts AND
  // the "All products" view. Before this, the counts were read from the whole Restaurant again on every change
  // of the Category list (a Menu switch, a Category edit, a reorder), and the "All products" view read it a
  // second time on top of that. The snapshot is read once per workspace visit, refreshed after a failed
  // reorder and on an explicit Retry; it never gates anything.
  const [catalogue, setCatalogue] = useState<Product[] | null>(null);
  // The order failure of the last reorder write, with the scope it belongs to: a failure of a list the User
  // has already left is never shown on the list that is on screen now.
  const [orderError, setOrderError] = useState<{ scope: ReorderScope; message: string } | null>(null);

  // Product availability writes are owned HERE, not by the list: `ProductList` is keyed by the selected Category and
  // remounts on every navigation, so a lock kept inside it would be lost while its request is still running. The ref is
  // the synchronous lock (state lags a render behind a fast double tap); the state drives the rows.
  const pendingAvailabilityRef = useRef<Set<string>>(new Set());
  const [pendingAvailabilityIds, setPendingAvailabilityIds] = useState<ReadonlySet<string>>(new Set());
  const [availabilityErrors, setAvailabilityErrors] = useState<Record<string, string>>({});
  const [categoryCreateRequest, setCategoryCreateRequest] = useState(0);
  const [startFreshOpen, setStartFreshOpen] = useState(false);

  // Restaurant Languages (FT-1, Section 4): the sole authority for which
  // secondary-locale translation tabs the Menu/Category editors show. Loaded
  // once here and passed down -- never hardcoded, and no separate fetch
  // duplicated in each editor. A load failure simply leaves this `null`,
  // which the editors treat as "no secondary languages yet" rather than
  // surfacing a second error banner for a non-critical concern.
  const [locales, setLocales] = useState<RestaurantLocalesResponse | null>(
    null,
  );

  // Mirrors `categories` synchronously: the "All products" load needs the current Menu's
  // Category ids and order at the moment it starts, before React has re-rendered.
  const categoriesRef = useRef<Category[] | null>(null);
  const selectedMenuIdRef = useRef<string | null>(null);
  const selectedCategoryIdRef = useRef<string | null>(null);
  // Mirrors `products` synchronously: the optimistic reorder needs the list as it is NOW, before React has
  // re-rendered.
  const productsRef = useRef<Product[] | null>(null);
  const menusRequestRef = useRef(0);
  const categoriesRequestRef = useRef(0);
  const productsRequestRef = useRef(0);
  // Phase 6A-7: the catalogue snapshot (see the state above) with its own guards -- a superseded read must not
  // replace a newer snapshot, and concurrent callers share ONE read.
  const catalogueRef = useRef<Product[] | null>(null);
  const catalogueRequestRef = useRef(0);
  const cataloguePromiseRef = useRef<Promise<Product[]> | null>(null);
  // Phase 6A-7: the reorder lock. It lives in a ref (not in state) because it must be taken in the same tick as
  // the tap that starts the write, and it is mirrored into state so the controls can be disabled.
  const reorderCoordinatorRef = useRef(createReorderCoordinator());
  const reorderBusyRef = useRef<Set<string>>(new Set());
  const [reorderBusyScopes, setReorderBusyScopes] = useState<ReadonlySet<string>>(new Set());

  /** The User left a list: a running reorder write of it must not touch the list that is on screen now. */
  const abandonReorderScope = useCallback((scope: ReorderScope) => {
    const coordinator = reorderCoordinatorRef.current;
    coordinator.markScopeStale(scope);
    coordinator.dropQueued(scope);
  }, []);

  /**
   * Phase 6A-7: the Restaurant's Product catalogue -- the ONE read that serves the rail's per-Category counts and
   * the "All products" view.
   *
   * - Concurrent callers share one read (the counts and the "All products" view usually need it in the same
   *   moment), and the snapshot is kept for the rest of the visit: a Category change, a Menu switch or a
   *   Category edit no longer reads the whole Restaurant again.
   * - `force` re-reads it -- the authoritative reload after a failed reorder, and the explicit Retry.
   * - A superseded answer never replaces a newer snapshot.
   */
  const loadCatalogue = useCallback(
    async ({ force = false }: { force?: boolean } = {}): Promise<Product[]> => {
      if (!force && catalogueRef.current) return catalogueRef.current;
      // A forced read never reuses a read that was already running: that one may be older than the write that
      // made the refresh necessary.
      if (!force && cataloguePromiseRef.current) return cataloguePromiseRef.current;
      const requestId = ++catalogueRequestRef.current;
      const token: { promise: Promise<Product[]> | null } = { promise: null };
      const promise = (async () => {
        try {
          const data = await menuApi.listProducts(restaurantId);
          if (catalogueRequestRef.current === requestId) {
            catalogueRef.current = data;
            setCatalogue(data);
          }
          return data;
        } finally {
          if (cataloguePromiseRef.current === token.promise) cataloguePromiseRef.current = null;
        }
      })();
      token.promise = promise;
      cataloguePromiseRef.current = promise;
      return promise;
    },
    [restaurantId],
  );

  const loadProducts = useCallback(
    async (categoryId: string, options: { force?: boolean } = {}): Promise<Product[] | null> => {
      // Fix, Section 2: a pre-flight identity check BEFORE incrementing the
      // counter. Without this, a mutation callback started under an old
      // Category (e.g. `onUpdated`/`onCreated` closures captured while that
      // Category was still selected) that resolves after the User has since
      // switched Category would still bump `productsRequestRef` here,
      // invalidating the CURRENT, valid in-flight request for the
      // now-selected Category -- even though this stale call's own response
      // was always going to be discarded anyway by the post-await check
      // below. A stale caller must never get to invalidate anything.
      if (selectedCategoryIdRef.current !== categoryId) {
        return null;
      }
      const requestId = ++productsRequestRef.current;
      try {
        let data: Product[];
        if (categoryId === ALL_PRODUCTS) {
          // Every Product of the SELECTED Menu: the Restaurant-wide list narrowed to this
          // Menu's Categories, in Category order and then product order. Phase 6A-7: that Restaurant-wide read
          // is the catalogue snapshot the rail's counts need as well -- one read, not one per view.
          const all = await loadCatalogue({ force: options.force });
          const order = new Map(
            (categoriesRef.current ?? []).map((category, index) => [category.id, index] as const),
          );
          data = all
            .filter((product) => order.has(product.categoryId))
            .sort(
              (a, b) =>
                (order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0) ||
                a.displayOrder - b.displayOrder,
            );
        } else {
          data = await menuApi.listProducts(restaurantId, categoryId);
        }
        if (
          productsRequestRef.current !== requestId ||
          selectedCategoryIdRef.current !== categoryId
        ) {
          return null; // superseded by a newer selection/request -- discard.
        }
        productsRef.current = data;
        setProducts(data);
        setProductsError(null);
        return data;
      } catch (error) {
        if (
          productsRequestRef.current !== requestId ||
          selectedCategoryIdRef.current !== categoryId
        ) {
          return null;
        }
        if (isUnauthenticatedError(error)) {
          redirectToLogin();
          return null;
        }
        setProductsError(describeError(error));
        return null;
      }
    },
    [restaurantId, loadCatalogue],
  );

  /**
   * Section 1A: the only path that changes `selectedCategoryId`. Invalidates
   * any in-flight Product load, then clears/sets state in one call (React
   * batches these into a single render) before starting the new load.
   */
  const selectCategory = useCallback(
    (categoryId: string | null) => {
      productsRequestRef.current += 1;
      // The User left the Category whose order was being written: that write must not touch the list on screen.
      const previousCategoryId = selectedCategoryIdRef.current;
      if (previousCategoryId && previousCategoryId !== ALL_PRODUCTS && previousCategoryId !== categoryId) {
        abandonReorderScope(categoryReorderScope(previousCategoryId));
      }
      // A different Category is a different list: its search and filters start clean (not while restoring the URL).
      if (!restorePendingRef.current && categoryId !== selectedCategoryIdRef.current) setFilters(NO_FILTERS);
      selectedCategoryIdRef.current = categoryId;
      setSelectedCategoryId(categoryId);
      setProducts(null);
      setProductsError(null);
      if (categoryId) {
        void loadProducts(categoryId);
      }
    },
    [loadProducts, abandonReorderScope],
  );

  const loadCategories = useCallback(
    async (menuId: string, selectId?: string) => {
      // Fix, Section 2: same pre-flight identity guard as loadProducts,
      // one level up -- a stale caller (a mutation callback resolving after
      // the User has since switched Menu) must never invalidate the current
      // request for the now-selected Menu.
      if (selectedMenuIdRef.current !== menuId) {
        return;
      }
      const requestId = ++categoriesRequestRef.current;
      try {
        const data = await menuApi.listCategories(restaurantId, menuId);
        if (
          categoriesRequestRef.current !== requestId ||
          selectedMenuIdRef.current !== menuId
        ) {
          return;
        }
        categoriesRef.current = data;
        setCategories(data);
        setCategoriesError(null);
        // A failed initial load must not consume the URL hint; retry validates it against this Menu's Categories.
        const requestedCategoryId = selectId ?? (
          restorePendingRef.current && menuId === initialContext.menuId ? initialContext.categoryId : null
        );
        const nextCategoryId =
          requestedCategoryId && data.some((category) => category.id === requestedCategoryId)
            ? requestedCategoryId
            : selectedCategoryIdRef.current === ALL_PRODUCTS && data.length > 0
              ? ALL_PRODUCTS
              : selectedCategoryIdRef.current &&
                  data.some(
                    (category) => category.id === selectedCategoryIdRef.current,
                  )
                ? selectedCategoryIdRef.current
                : data.length > 0
                  ? ALL_PRODUCTS
                  : null;
        if (nextCategoryId !== selectedCategoryIdRef.current) {
          selectCategory(nextCategoryId);
        }
        restorePendingRef.current = false; // the URL context (if any) has been applied
      } catch (error) {
        if (
          categoriesRequestRef.current !== requestId ||
          selectedMenuIdRef.current !== menuId
        ) {
          return;
        }
        if (isUnauthenticatedError(error)) {
          redirectToLogin();
          return;
        }
        setCategoriesError(describeError(error));
      }
    },
    [restaurantId, selectCategory, initialContext],
  );

  /**
   * Section 1A: the only path that changes `selectedMenuId`. Invalidates any
   * in-flight Category load AND any in-flight Product load (Products are
   * nested beneath Categories, so a Menu change must invalidate both
   * levels), clears every level's state in one call, then starts the new
   * Categories load.
   */
  const selectMenu = useCallback(
    (menuId: string | null, categorySelectId?: string) => {
      categoriesRequestRef.current += 1;
      productsRequestRef.current += 1;
      // The User left the Menu (and its Category) whose order was being written.
      const previousMenuId = selectedMenuIdRef.current;
      const previousCategoryId = selectedCategoryIdRef.current;
      if (previousMenuId && previousMenuId !== menuId) {
        abandonReorderScope(menuReorderScope(previousMenuId));
      }
      if (previousCategoryId && previousCategoryId !== ALL_PRODUCTS) {
        abandonReorderScope(categoryReorderScope(previousCategoryId));
      }
      if (!restorePendingRef.current) setFilters(NO_FILTERS);
      selectedMenuIdRef.current = menuId;
      selectedCategoryIdRef.current = null;
      categoriesRef.current = null;
      setSelectedMenuId(menuId);
      setCategories(null);
      setCategoriesError(null);
      setSelectedCategoryId(null);
      setProducts(null);
      setProductsError(null);
      if (menuId) {
        void loadCategories(menuId, categorySelectId);
      }
    },
    [loadCategories, abandonReorderScope],
  );

  /**
   * Micro-fix, Section 1: `menusRequestRef` mirrors the same request-
   * generation guard already used for Categories/Products, one level up.
   * There is no "parent id" to also check here (Menu list has no parent),
   * so the generation counter alone is the whole guard: a stale Menu-list
   * response must never overwrite a newer Menu list, its primary
   * indicators, or trigger fallback selection from an older snapshot, and
   * a stale failure must never surface over a since-succeeded newer
   * request.
   */
  const loadMenus = useCallback(
    async (selectId?: string, categorySelectId?: string) => {
      const requestId = ++menusRequestRef.current;
      try {
        const data = await menuApi.listMenus(restaurantId);
        if (menusRequestRef.current !== requestId) {
          return; // superseded by a newer Menu-list request -- discard.
        }
        setMenus(data);
        setMenusError(null);
        if (data.length === 0) restorePendingRef.current = false; // nothing to restore into
        // Resolve the entry hint on successful loads, including retry, unless the user has navigated meanwhile.
        const requestedMenuId = selectId ?? (restorePendingRef.current ? initialContext.menuId : null);
        const selectIdKnown = Boolean(requestedMenuId && data.some((menu) => menu.id === requestedMenuId));
        const nextMenuId =
          requestedMenuId && selectIdKnown
            ? requestedMenuId
            : selectedMenuIdRef.current &&
                data.some((menu) => menu.id === selectedMenuIdRef.current)
              ? selectedMenuIdRef.current
              : pickInitialMenuId(data);
        if (nextMenuId !== selectedMenuIdRef.current) {
          selectMenu(nextMenuId, selectIdKnown ? categorySelectId : undefined);
        }
      } catch (error) {
        if (menusRequestRef.current !== requestId) {
          return;
        }
        if (isUnauthenticatedError(error)) {
          redirectToLogin();
          return;
        }
        setMenusError(describeError(error));
      }
    },
    [restaurantId, selectMenu, initialContext],
  );

  useEffect(() => {
    // `queueMicrotask` here is purely to satisfy eslint-plugin-react-hooks'
    // `set-state-in-effect` rule, which traces into `loadMenus` and flags a
    // direct call as a potential cascading-render footgun -- this has
    // nothing to do with the race-safety guarantees above (those live in
    // the requestId/ref checks in loadMenus/loadCategories/loadProducts,
    // not in timing). This is the one-time "fetch on mount" call; every
    // other Menu load already goes through selectMenu/loadMenus explicitly.
    queueMicrotask(() => {
      void loadMenus();
    });
    // `initialContext` is only meaningful for this one mount-time restore
    // (`useState` never changes it) -- a later Restaurant-Language or other
    // change never re-triggers Menu re-selection.
  }, [loadMenus, initialContext]);

  useEffect(() => {
    queueMicrotask(() => {
      settingsApi
        .getRestaurantLocales(restaurantId)
        .then(setLocales)
        .catch(() => {
          // Non-critical for this workspace: editors simply show only the
          // default-locale fields until this succeeds on a future render.
        });
    });
  }, [restaurantId]);

  /**
   * Phase 6A-7: the rail's per-Category counts, derived from the catalogue snapshot. A display aid only: it never
   * gates anything, and without the snapshot the rail simply shows no numbers.
   */
  const productCounts = useMemo(() => {
    if (!catalogue) return null;
    const counts: Record<string, number> = {};
    for (const product of catalogue) {
      counts[product.categoryId] = (counts[product.categoryId] ?? 0) + 1;
    }
    return counts;
  }, [catalogue]);

  useEffect(() => {
    queueMicrotask(() => {
      // The counts need the Restaurant's Product catalogue. It is read ONCE per visit (and again when the
      // "All products" view is opened), never on every change of the Category list.
      void loadCatalogue().catch(() => {
        // Counts are a convenience: without them the rail simply shows no numbers.
      });
    });
  }, [loadCatalogue]);

  // ---- Phase 6A-7: the reorder writes ---------------------------------------------------------------------------------
  // One write per list at a time, a move made during a write is queued (never sent as an overlapping write), a
  // write whose list the User has left is never applied, and every failure ends in an authoritative reload.

  function setReorderBusy(scope: ReorderScope, busy: boolean) {
    if (busy) reorderBusyRef.current.add(scope);
    else reorderBusyRef.current.delete(scope);
    setReorderBusyScopes(new Set(reorderBusyRef.current));
  }

  /** Optimistic: the new order shows immediately. */
  function applyCategoryOrder(order: string[]) {
    const byId = new Map((categoriesRef.current ?? []).map((category) => [category.id, category]));
    const reordered = order
      .map((id) => byId.get(id))
      .filter((category): category is Category => category !== undefined);
    categoriesRef.current = reordered;
    setCategories(reordered);
  }

  /** Optimistic: the new order shows immediately. */
  function applyProductOrder(order: string[]) {
    const byId = new Map((productsRef.current ?? []).map((product) => [product.id, product]));
    const reordered = order
      .map((id) => byId.get(id))
      .filter((product): product is Product => product !== undefined);
    productsRef.current = reordered;
    setProducts(reordered);
    // The catalogue snapshot backs the "All products" view: it carries the new order too, or that view would
    // show the old one the next time it is built from the snapshot.
    patchCatalogueOrder(order);
  }

  /**
   * The catalogue snapshot mirrors the confirmed state of the Products it holds. Without this the "All products"
   * view -- which is built from the snapshot -- could show an availability or an order this workspace has already
   * changed.
   */
  function patchCatalogue(rows: readonly Product[]) {
    const snapshot = catalogueRef.current;
    if (!snapshot) return;
    const byId = new Map(rows.map((row) => [row.id, row]));
    const next = snapshot.map((product) => {
      const row = byId.get(product.id);
      return row
        ? { ...product, displayOrder: row.displayOrder, availability: row.availability }
        : product;
    });
    catalogueRef.current = next;
    setCatalogue(next);
  }

  /** The same, for the optimistic order of a Category's Products. */
  function patchCatalogueOrder(order: readonly string[]) {
    const snapshot = catalogueRef.current;
    if (!snapshot) return;
    const positions = new Map(order.map((id, index) => [id, index]));
    const next = snapshot.map((product) => {
      const index = positions.get(product.id);
      return index === undefined ? product : { ...product, displayOrder: index };
    });
    catalogueRef.current = next;
    setCatalogue(next);
  }

  async function sendCategoryOrder(menuId: string, scope: ReorderScope, order: string[]) {
    const coordinator = reorderCoordinatorRef.current;
    const write = coordinator.begin(scope);
    if (!write) {
      // A write of this list is still running: remember the newest order and send it when that write finishes.
      coordinator.enqueue(scope, order);
      return;
    }
    setReorderBusy(scope, true);
    try {
      await menuApi.reorderCategories(restaurantId, menuId, order);
    } catch (error) {
      const failure = classifyReorderFailure(error);
      if (failure === 'unauthenticated') {
        redirectToLogin();
        return;
      }
      coordinator.dropQueued(scope);
      if (coordinator.isCurrent(write)) {
        setOrderError({
          scope,
          message: failure === 'order-mismatch' ? t('menu.reorder.mismatch') : t('menu.reorder.failed'),
        });
      }
      // The Backend's order is the truth: the optimistic order is replaced by it.
      void loadCategories(menuId);
      return;
    } finally {
      coordinator.finish(write);
      setReorderBusy(scope, false);
    }
    // A move made while the write ran goes out now -- as the next write, never as an overlapping one.
    const queued = coordinator.takeQueued(scope);
    if (queued && selectedMenuIdRef.current === menuId) {
      void sendCategoryOrder(menuId, scope, queued);
    }
  }

  async function sendProductOrder(categoryId: string, scope: ReorderScope, order: string[]) {
    const coordinator = reorderCoordinatorRef.current;
    const write = coordinator.begin(scope);
    if (!write) {
      // A write of this list is still running: remember the newest order and send it when that write finishes.
      coordinator.enqueue(scope, order);
      return;
    }
    setReorderBusy(scope, true);
    try {
      await menuApi.reorderProducts(restaurantId, categoryId, order);
    } catch (error) {
      const failure = classifyReorderFailure(error);
      if (failure === 'unauthenticated') {
        redirectToLogin();
        return;
      }
      coordinator.dropQueued(scope);
      if (coordinator.isCurrent(write)) {
        setOrderError({
          scope,
          message: failure === 'order-mismatch' ? t('menu.reorder.mismatch') : t('menu.reorder.failed'),
        });
      }
      // The Backend's order is the truth: the optimistic order is replaced by it.
      void loadProducts(categoryId, { force: true }).then((authoritative) => {
        if (authoritative) patchCatalogue(authoritative);
      });
      return;
    } finally {
      coordinator.finish(write);
      setReorderBusy(scope, false);
    }
    // A move made while the write ran goes out now -- as the next write, never as an overlapping one.
    const queued = coordinator.takeQueued(scope);
    if (queued && selectedCategoryIdRef.current === categoryId) {
      void sendProductOrder(categoryId, scope, queued);
    }
  }

  function handleReorderCategories(categoryIds: string[]) {
    const menuId = selectedMenuIdRef.current;
    if (!menuId) return;
    applyCategoryOrder(categoryIds);
    setOrderError(null);
    void sendCategoryOrder(menuId, menuReorderScope(menuId), categoryIds);
  }

  function handleReorderProducts(productIds: string[]) {
    const categoryId = selectedCategoryIdRef.current;
    if (!categoryId || categoryId === ALL_PRODUCTS) return;
    applyProductOrder(productIds);
    setOrderError(null);
    void sendProductOrder(categoryId, categoryReorderScope(categoryId), productIds);
  }

  // ---- Phase 6A-4: the URL mirrors what is on screen ---------------------------------------------------------------
  const menuContext = useMemo<MenuContext>(
    () => ({ menuId: selectedMenuId, categoryId: selectedCategoryId, filters }),
    [selectedMenuId, selectedCategoryId, filters],
  );
  // Written only once the selection is settled: a Menu with its Categories loaded and a Category (or All products)
  // chosen -- or a Menu that has no Category at all. Never while Menus are loading or after a failed load.
  const contextReady =
    menus !== null &&
    selectedMenuId !== null &&
    categories !== null &&
    (selectedCategoryId !== null || categories.length === 0);
  const urlContextRef = useRef<MenuContext | null>(null);

  /** Rewrites the address bar to the current context. `replaceState`: no history entry, no navigation, no request. */
  const syncUrl = useCallback(() => {
    const context = urlContextRef.current;
    if (!context) return;
    const current = window.location.search.replace(/^\?/, '');
    const next = replaceMenuContextInSearch(current, context);
    if (next === current) return;
    window.history.replaceState(null, '', `${window.location.pathname}${next ? `?${next}` : ''}${window.location.hash}`);
  }, []);

  useEffect(() => {
    urlContextRef.current = contextReady ? menuContext : null;
    if (!contextReady) return undefined;
    const timer = window.setTimeout(syncUrl, URL_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [contextReady, menuContext, syncUrl]);

  /** A person chose a Menu or Category: whatever was being restored from the URL no longer applies. */
  function handleSelectMenu(menuId: string | null) {
    restorePendingRef.current = false;
    selectMenu(menuId);
  }
  function handleSelectCategory(categoryId: string | null) {
    restorePendingRef.current = false;
    selectCategory(categoryId);
  }

  async function handleSetAvailability(product: Product, available: boolean) {
    if (!canManage || pendingAvailabilityRef.current.has(product.id)) return;
    pendingAvailabilityRef.current.add(product.id);
    setPendingAvailabilityIds(new Set(pendingAvailabilityRef.current));
    setAvailabilityErrors((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
    try {
      const result = await menuApi.updateProductAvailability(
        restaurantId,
        product.id,
        available ? 'AVAILABLE' : 'SOLD_OUT',
      );
      reconcileAvailability(product.id, result.availability);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      if (error instanceof ApiError && error.code === 'PRODUCT_NOT_FOUND') {
        const scope = selectedCategoryIdRef.current;
        // A refresh is authoritative: the Product is gone, so the list is read again.
        if (scope) void loadProducts(scope, { force: true });
        return;
      }
      setAvailabilityErrors((current) => ({
        ...current,
        [product.id]: t('menu.products.availabilityFailed', {
          name: `\u2068${product.translation.name}\u2069`,
          reason: describeError(error),
        }),
      }));
    } finally {
      pendingAvailabilityRef.current.delete(product.id);
      setPendingAvailabilityIds(new Set(pendingAvailabilityRef.current));
    }
  }

  /**
   * A write was confirmed by the Backend. Reconcile against the scope that is on screen NOW (the ref, not the Category
   * the tap came from): the confirmed value goes into the list if the product is listed there, and a fresh load of the
   * current scope follows -- it supersedes every older in-flight list request, so none of those can put the old state
   * back. A scope that does not list the product is left alone and simply loads the new value when it is next opened.
   */
  function reconcileAvailability(productId: string, availability: ProductAvailability) {
    setProducts((current) =>
      current
        ? current.map((product) => (product.id === productId ? { ...product, availability } : product))
        : current,
    );
    // The catalogue snapshot backs the "All products" view: the confirmed value goes into it as well.
    const snapshot = catalogueRef.current;
    if (snapshot) {
      const next = snapshot.map((product) =>
        product.id === productId ? { ...product, availability } : product,
      );
      catalogueRef.current = next;
      setCatalogue(next);
    }
    const scope = selectedCategoryIdRef.current;
    // A refresh is authoritative: it reads the Backend again (the "All products" view is built from the
    // catalogue snapshot, so it must be re-read here -- never served from the snapshot).
    if (scope) void loadProducts(scope, { force: true });
  }

  function handleCategoryMoved(movedCategory: Category) {
    if (movedCategory.menuId !== selectedMenuIdRef.current || movedCategory.id !== selectedCategoryIdRef.current) {
      restorePendingRef.current = false;
    }
    if (movedCategory.menuId === selectedMenuId) {
      // Defensive: the "move to" control excludes the current Menu, so this
      // should not happen in practice, but a same-Menu "move" is a no-op --
      // just reselect it without forcing a redundant reload.
      selectCategory(movedCategory.id);
      return;
    }
    selectMenu(movedCategory.menuId, movedCategory.id);
  }

  if (menusError && !menus) {
    return (
      <Alert variant="error">
        <div className="flex items-center justify-between gap-4">
          <span>{menusError}</span>
          <Button variant="secondary" size="sm" onClick={() => void loadMenus()}>
            {t('common.retry')}
          </Button>
        </div>
      </Alert>
    );
  }

  const isAllProducts = selectedCategoryId === ALL_PRODUCTS;
  // Phase 6A-7: which lists are on screen, and which of them is saving an order right now.
  const categoriesScope = selectedMenuId ? menuReorderScope(selectedMenuId) : null;
  const productsScope =
    selectedCategoryId && selectedCategoryId !== ALL_PRODUCTS
      ? categoryReorderScope(selectedCategoryId)
      : null;
  const categoriesReorderBusy = categoriesScope !== null && reorderBusyScopes.has(categoriesScope);
  const productsReorderBusy = productsScope !== null && reorderBusyScopes.has(productsScope);
  // A failure of a list the User has left is never shown on the list that is on screen now.
  const visibleOrderError =
    orderError && (orderError.scope === categoriesScope || orderError.scope === productsScope)
      ? orderError
      : null;
  const selectedCategory = categories?.find((category) => category.id === selectedCategoryId);
  const categoryNames: Record<string, string> = {};
  for (const category of categories ?? []) {
    categoryNames[category.id] = category.translation.name;
  }
  const selectedMenu = menus?.find((menu) => menu.id === selectedMenuId);
  const currentPrimaryMenu = menus?.find((menu) => menu.isPrimary && menu.status === 'ACTIVE');

  return (
    <div className="flex flex-col gap-6">
      <MenuHubBackLink restaurantId={restaurantId} parent="hub" />
      <PageHeader
        title={t('menu.title')}
        description={t('menu.subtitle')}
        actions={
          <>
            {canManage && canImportMenu ? (
              <Button asChild variant="secondary">
                <Link href={`/staff/restaurants/${restaurantId}/menu/import`}>{t('import.entry')}</Link>
              </Button>
            ) : null}
            <OpenGuestMenuButton />
          </>
        }
      />

      <MenuSectionTabs restaurantId={restaurantId} active="products" offersEnabled={offersEnabled} promotionsEnabled={promotionsEnabled} />

      {!canManage && hasMenuManagePermission ? (
        <Alert variant="info">{t('menu.needsFullScope')}</Alert>
      ) : null}

      <MenuContextBar
        menus={menus}
        error={menusError}
        selectedMenuId={selectedMenuId}
        onSelectMenu={handleSelectMenu}
        onRetry={() => void loadMenus()}
        canManage={canManage}
        restaurantId={restaurantId}
        locales={locales}
        onCreated={(created) => {
          restorePendingRef.current = false;
          void loadMenus(created.id);
        }}
        onUpdated={() => void loadMenus()}
        onPrimaryChanged={() => void loadMenus()}
        onMenuNotFound={() => void loadMenus()}
        onStartFresh={currentPrimaryMenu ? () => setStartFreshOpen(true) : undefined}
      />

      {canManage && currentPrimaryMenu ? (
        <StartFreshMenuAction
          restaurantId={restaurantId}
          primaryMenuId={currentPrimaryMenu.id}
          primaryMenuName={currentPrimaryMenu.translation.name}
          open={startFreshOpen}
          onOpenChange={setStartFreshOpen}
          showTrigger={false}
          onCompleted={(menuId) => {
            restorePendingRef.current = false;
            void loadMenus(menuId);
          }}
        />
      ) : null}

      {visibleOrderError ? <Alert variant="error">{visibleOrderError.message}</Alert> : null}

      {/* Responsive fix: the Category rail + Product workspace split waits
          for `xl` (1280px), not `lg` (1024px) -- `lg` is also where the
          Staff Sidebar itself becomes persistent (RestaurantSidebar.tsx),
          and the *remaining* content area at exactly that width (viewport
          minus the ~264px Sidebar and page gutters) is too narrow for the
          Product table's real minimum content width, which was causing
          genuine document-level horizontal overflow at ~1024-1150px
          viewports. Below `xl`, Categories/Products keep using the
          mobile/tablet chip+card pattern regardless of whether the
          Sidebar happens to already be persistent. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[260px_1fr]">
        {/* Section 1C: keying by the selected Menu forces a fresh
            CategoryNavigation instance (fresh local form state) whenever
            the Menu changes -- an Edit/Create form left open under the
            previous Menu cannot survive underneath the new one. */}
        <CategoryNavigation
          key={`menu-${selectedMenuId ?? 'none'}`}
          restaurantId={restaurantId}
          menuId={selectedMenuId}
          menus={menus ?? []}
          categories={categories}
          error={categoriesError}
          locales={locales}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={handleSelectCategory}
          onRetry={() => {
            if (selectedMenuId) void loadCategories(selectedMenuId);
          }}
          canManage={canManage}
          onCreated={(created) => {
            if (selectedMenuId && selectedMenuIdRef.current === selectedMenuId) {
              restorePendingRef.current = false;
              void loadCategories(selectedMenuId, created.id);
            }
          }}
          onUpdated={(updated) => {
            if (selectedMenuId && selectedMenuIdRef.current === selectedMenuId) {
              if (updated.id !== selectedCategoryIdRef.current) restorePendingRef.current = false;
              void loadCategories(selectedMenuId, updated.id);
            }
          }}
          onMoved={handleCategoryMoved}
          onCategoryNotFound={() => {
            if (selectedMenuId) void loadCategories(selectedMenuId);
          }}
          onMenuNotFound={() => void loadMenus()}
          productCounts={productCounts}
          reorderBusy={categoriesReorderBusy}
          onReorder={(categoryIds) => void handleReorderCategories(categoryIds)}
          createRequest={categoryCreateRequest}
        />
        {/* Section 1C: same reasoning, keyed by the selected Category. */}
        <ProductList
          key={`category-${selectedCategoryId ?? 'none'}`}
          restaurantId={restaurantId}
          categoryId={isAllProducts ? null : selectedCategoryId}
          isAllProducts={isAllProducts}
          categoryNames={categoryNames}
          categoryName={selectedCategory?.translation.name}
          menuName={selectedMenu?.translation.name}
          products={products}
          error={productsError}
          onRetry={() => {
            // An explicit Retry always re-reads: the snapshot may be the reason the User is retrying.
            if (selectedCategoryId) void loadProducts(selectedCategoryId, { force: true });
          }}
          canManage={canManage}
          canCreateCategory={canManage && selectedMenuId !== null && categories?.length === 0}
          onCreateCategory={() => setCategoryCreateRequest((request) => request + 1)}
          currencyCode={currencyCode}
          pendingProductIds={pendingAvailabilityIds}
          availabilityErrors={availabilityErrors}
          onSetAvailability={(product, available) => void handleSetAvailability(product, available)}
          reorderBusy={productsReorderBusy}
          onReorder={(productIds) => void handleReorderProducts(productIds)}
          filters={filters}
          onFiltersChange={setFilters}
          menuContext={menuContext}
          onLeave={syncUrl}
        />
      </div>
    </div>
  );
}
