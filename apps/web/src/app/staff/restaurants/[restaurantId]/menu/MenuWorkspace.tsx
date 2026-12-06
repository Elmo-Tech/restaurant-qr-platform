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
  applyOrder,
  categoryReorderScope,
  classifyReorderFailure,
  createReorderCoordinator,
  menuReorderScope,
  type ReorderFailure,
  type ReorderPhase,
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

/** How often a recovery read is re-issued when a newer read of the same list keeps taking over (it never loops forever). */
const RECOVERY_READ_ATTEMPTS = 3;

/** The outcome of one authoritative list read: applied to the screen, failed, or taken over by a newer read. */
type ListRead<T> = { status: 'applied'; data: T } | { status: 'failed'; error: unknown } | { status: 'superseded' };

/**
 * One reorderable list, as the reorder writes and their recovery see it. The workspace has two: a Menu's Categories
 * and a Category's Products. Everything the write path needs about a list is here, so the two share ONE path.
 */
interface OrderList {
  scope: ReorderScope;
  /** The list is on screen right now. */
  isSelected: () => boolean;
  /** The reorder write. */
  write: (order: string[]) => Promise<unknown>;
  /** The Backend confirmed `order`: the authoritative data takes it. */
  commit: (order: string[]) => void;
  /** Reads the list from the Backend and applies it wherever it is shown. Throws when it cannot be read. */
  readAuthoritative: () => Promise<void>;
}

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
  // Phase 6A-7: a move the User made but the Backend has not confirmed. It is kept APART from the authoritative
  // lists above (`categories`, `products`, `catalogue`) and laid over them for display only (`applyOrder`), so a
  // failed write -- or a list the User has left -- can never leave a guess behind in the authoritative data, and
  // the "All products" view is never built from it.
  const [orderOverlay, setOrderOverlay] = useState<Readonly<Record<ReorderScope, readonly string[]>>>({});
  // Which lists are locked, and why: a write is running, its authoritative reload is running, or that reload failed.
  // The lock itself is the coordinator's (synchronous); this mirrors it for the controls and the messages.
  const [reorderPhases, setReorderPhases] = useState<Readonly<Record<ReorderScope, ReorderPhase>>>({});
  // The explanation of a failed write, per scope: shown only on a list that was on screen when the write failed
  // and only once the list has been reloaded (the message says so).
  const [orderNotices, setOrderNotices] = useState<Readonly<Record<ReorderScope, string>>>({});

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
  const menusRequestRef = useRef(0);
  const categoriesRequestRef = useRef(0);
  const productsRequestRef = useRef(0);
  // Phase 6A-7: the catalogue snapshot (see the state above) with its own guards -- a superseded read must not
  // replace a newer snapshot, and concurrent callers share ONE read.
  const catalogueRef = useRef<Product[] | null>(null);
  const catalogueRequestRef = useRef(0);
  const cataloguePromiseRef = useRef<Promise<Product[]> | null>(null);
  // One clock for everything that can change the catalogue snapshot: a read takes a stamp when it STARTS, a
  // confirmed write takes one when it is applied. A read replays the confirmed edits that are newer than its own
  // stamp (it was asked before them, so its answer may predate them), and a reconcile read -- the one that follows
  // a failed reorder -- is dropped if a newer full read has already been applied. So neither an older answer nor a
  // reconcile can put an older state over a confirmed availability, a confirmed order or a newer read.
  const catalogueStampRef = useRef(0);
  const catalogueAppliedStampRef = useRef(0);
  const catalogueReadsInFlightRef = useRef(0);
  const catalogueEditsRef = useRef<{ stamp: number; apply: (products: Product[]) => Product[] }[]>([]);
  // Phase 6A-7: the reorder lock. It lives in a ref (not in state) because it must be taken in the same tick as
  // the tap that starts the write; the phases above mirror it so the controls can be disabled.
  const reorderCoordinatorRef = useRef(createReorderCoordinator());
  // The lists whose write failed, so a Retry of the READ can find them again (it never repeats the write), and the
  // explanation to show once the list has been reloaded.
  const recoveryListsRef = useRef<Map<ReorderScope, OrderList>>(new Map());
  const pendingNoticeRef = useRef<Map<ReorderScope, string | null>>(new Map());

  const setReorderPhase = useCallback((scope: ReorderScope, phase: ReorderPhase | null) => {
    setReorderPhases((current) => {
      if ((current[scope] ?? null) === phase) return current;
      const next = { ...current };
      if (phase) next[scope] = phase;
      else delete next[scope];
      return next;
    });
  }, []);
  const setOverlay = useCallback((scope: ReorderScope, order: readonly string[] | null) => {
    setOrderOverlay((current) => {
      if (!order && !(scope in current)) return current;
      const next = { ...current };
      if (order) next[scope] = order;
      else delete next[scope];
      return next;
    });
  }, []);
  const setNotice = useCallback((scope: ReorderScope, message: string | null) => {
    setOrderNotices((current) => {
      if (!message && !(scope in current)) return current;
      const next = { ...current };
      if (message) next[scope] = message;
      else delete next[scope];
      return next;
    });
  }, []);

  /**
   * The User left a list: a running reorder write of it must not touch the list that is on screen now, an order
   * queued behind it is never sent, and neither the move nor its failure message follows the User back. The
   * write itself is NOT cancelled and its lock stays: it settles, and its outcome is reconciled (see `submitOrder`).
   */
  const abandonReorderScope = useCallback(
    (scope: ReorderScope) => {
      const coordinator = reorderCoordinatorRef.current;
      coordinator.markScopeStale(scope);
      coordinator.dropQueued(scope);
      setOverlay(scope, null);
      setNotice(scope, null);
    },
    [setOverlay, setNotice],
  );

  /**
   * Applies a change to the catalogue snapshot and remembers it for any full read that is still on its way: that
   * read was asked before this change, so it replays it onto its own answer.
   */
  const editCatalogue = useCallback((apply: (products: Product[]) => Product[], stamp?: number) => {
    const editStamp = stamp ?? ++catalogueStampRef.current;
    if (catalogueReadsInFlightRef.current > 0) catalogueEditsRef.current.push({ stamp: editStamp, apply });
    const snapshot = catalogueRef.current;
    if (!snapshot) return;
    const next = apply(snapshot);
    catalogueRef.current = next;
    setCatalogue(next);
  }, []);

  /** A confirmed Product order goes into the catalogue snapshot (the "All products" view is built from it). */
  const commitCatalogueOrder = useCallback(
    (order: readonly string[]) => {
      const positions = new Map(order.map((id, index) => [id, index] as const));
      editCatalogue((products) =>
        products.map((product) => {
          const index = positions.get(product.id);
          return index === undefined ? product : { ...product, displayOrder: index };
        }),
      );
    },
    [editCatalogue],
  );

  /** Runs a catalogue-related read so that confirmed edits made while it is on its way are remembered for it. */
  const trackCatalogueRead = useCallback(async <T,>(read: () => Promise<T>): Promise<T> => {
    catalogueReadsInFlightRef.current += 1;
    try {
      return await read();
    } finally {
      catalogueReadsInFlightRef.current -= 1;
      if (catalogueReadsInFlightRef.current === 0) catalogueEditsRef.current = [];
    }
  }, []);

  /**
   * One Category's Products as the Backend answered them, applied to the catalogue snapshot: the Category's actual
   * MEMBERSHIP (a Product somebody else added appears, one that was removed goes -- so the "All products" view and the
   * rail's counts follow) and the order. An existing row keeps everything else the snapshot knows about it, so a
   * confirmed availability is never put back by this answer; a row the snapshot did not hold yet takes the answer plus
   * whatever was confirmed since the read was asked. `stamp` is taken when the read started: a newer full read that
   * was already applied wins and this answer is dropped.
   *
   * A Product that was moved to ANOTHER Category by somebody else cannot be told from a removed one by this read, so it
   * leaves this Category's membership and is back in the snapshot with the next full read (a reload or Retry).
   */
  const reconcileCatalogueCategory = useCallback(
    (categoryId: string, rows: readonly Product[], stamp: number) => {
      if (catalogueAppliedStampRef.current > stamp) return;
      const newer = catalogueEditsRef.current.filter((edit) => edit.stamp > stamp);
      editCatalogue((products) => {
        const answered = new Map(rows.map((row) => [row.id, row] as const));
        const known = new Set(products.map((product) => product.id));
        const kept = products
          .filter((product) => product.categoryId !== categoryId || answered.has(product.id))
          .map((product) => {
            const row = answered.get(product.id);
            return row ? { ...product, categoryId: row.categoryId, displayOrder: row.displayOrder } : product;
          });
        const added = rows.filter((row) => !known.has(row.id));
        return [...kept, ...newer.reduce((current, edit) => edit.apply(current), [...added])];
      }, stamp);
    },
    [editCatalogue],
  );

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
      const stamp = ++catalogueStampRef.current;
      catalogueReadsInFlightRef.current += 1;
      const token: { promise: Promise<Product[]> | null } = { promise: null };
      const promise = (async () => {
        try {
          const read = await menuApi.listProducts(restaurantId);
          // Whatever was confirmed since this read was asked is newer than its answer.
          const data = catalogueEditsRef.current
            .filter((edit) => edit.stamp > stamp)
            .reduce((rows, edit) => edit.apply(rows), read);
          if (catalogueRequestRef.current === requestId) {
            catalogueRef.current = data;
            catalogueAppliedStampRef.current = Math.max(catalogueAppliedStampRef.current, stamp);
            setCatalogue(data);
          }
          return data;
        } finally {
          catalogueReadsInFlightRef.current -= 1;
          if (catalogueReadsInFlightRef.current === 0) catalogueEditsRef.current = [];
          if (cataloguePromiseRef.current === token.promise) cataloguePromiseRef.current = null;
        }
      })();
      token.promise = promise;
      cataloguePromiseRef.current = promise;
      return promise;
    },
    [restaurantId],
  );

  /** The "All products" view: the catalogue narrowed to the SELECTED Menu's Categories, in Category order, then Product order. */
  const buildAllProducts = useCallback((all: readonly Product[]): Product[] => {
    const order = new Map((categoriesRef.current ?? []).map((category, index) => [category.id, index] as const));
    return all
      .filter((product) => order.has(product.categoryId))
      .sort(
        (a, b) =>
          (order.get(a.categoryId) ?? 0) - (order.get(b.categoryId) ?? 0) || a.displayOrder - b.displayOrder,
      );
  }, []);

  /**
   * Rebuilds the "All products" view from the catalogue snapshot -- no request, and it never supersedes a read that
   * is on its way (that read brings its own answer). Used when the snapshot itself changed under the view.
   */
  const rebuildAllProducts = useCallback(() => {
    if (selectedCategoryIdRef.current !== ALL_PRODUCTS) return;
    const snapshot = catalogueRef.current;
    if (!snapshot) return;
    const data = buildAllProducts(snapshot);
    setProducts((current) => (current === null ? current : data));
  }, [buildAllProducts]);

  /**
   * `quiet`: the caller reports a failure itself (a reorder recovery) -- the list keeps what it shows and its own
   * error state is not touched. The result says what became of the read; callers that only want the refresh ignore it.
   */
  const loadProducts = useCallback(
    async (
      categoryId: string,
      options: { force?: boolean; quiet?: boolean } = {},
    ): Promise<ListRead<Product[]>> => {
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
        return { status: 'superseded' };
      }
      const requestId = ++productsRequestRef.current;
      try {
        let data: Product[];
        if (categoryId === ALL_PRODUCTS) {
          // Every Product of the SELECTED Menu: the Restaurant-wide list narrowed to this
          // Menu's Categories, in Category order and then product order. Phase 6A-7: that Restaurant-wide read
          // is the catalogue snapshot the rail's counts need as well -- one read, not one per view.
          data = buildAllProducts(await loadCatalogue({ force: options.force }));
        } else {
          data = await menuApi.listProducts(restaurantId, categoryId);
        }
        if (
          productsRequestRef.current !== requestId ||
          selectedCategoryIdRef.current !== categoryId
        ) {
          return { status: 'superseded' }; // superseded by a newer selection/request -- discard.
        }
        setProducts(data);
        setProductsError(null);
        return { status: 'applied', data };
      } catch (error) {
        if (
          productsRequestRef.current !== requestId ||
          selectedCategoryIdRef.current !== categoryId
        ) {
          return { status: 'superseded' };
        }
        if (options.quiet) return { status: 'failed', error };
        if (isUnauthenticatedError(error)) {
          redirectToLogin();
          return { status: 'failed', error };
        }
        setProductsError(describeError(error));
        return { status: 'failed', error };
      }
    },
    [restaurantId, loadCatalogue, buildAllProducts],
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
    async (menuId: string, selectId?: string, options: { quiet?: boolean } = {}): Promise<ListRead<Category[]>> => {
      // Fix, Section 2: same pre-flight identity guard as loadProducts,
      // one level up -- a stale caller (a mutation callback resolving after
      // the User has since switched Menu) must never invalidate the current
      // request for the now-selected Menu.
      if (selectedMenuIdRef.current !== menuId) {
        return { status: 'superseded' };
      }
      const requestId = ++categoriesRequestRef.current;
      try {
        const data = await menuApi.listCategories(restaurantId, menuId);
        if (
          categoriesRequestRef.current !== requestId ||
          selectedMenuIdRef.current !== menuId
        ) {
          return { status: 'superseded' };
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
        return { status: 'applied', data };
      } catch (error) {
        if (
          categoriesRequestRef.current !== requestId ||
          selectedMenuIdRef.current !== menuId
        ) {
          return { status: 'superseded' };
        }
        if (options.quiet) return { status: 'failed', error };
        if (isUnauthenticatedError(error)) {
          redirectToLogin();
          return { status: 'failed', error };
        }
        setCategoriesError(describeError(error));
        return { status: 'failed', error };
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
  // One write per list at a time; a move made during a write is queued (never sent as an overlapping write); a write
  // whose list the User has left is never applied to what is on screen; and every failed or uncertain write ends in an
  // authoritative reload of ITS list -- wherever the User is by then -- during which that list stays locked.

  /** The Categories of a Menu. */
  function categoryOrderList(menuId: string): OrderList {
    return {
      scope: menuReorderScope(menuId),
      isSelected: () => selectedMenuIdRef.current === menuId,
      write: (order) => menuApi.reorderCategories(restaurantId, menuId, order),
      commit: (order) => {
        if (selectedMenuIdRef.current !== menuId) return;
        const confirmed = applyOrder(categoriesRef.current ?? [], order).map((category, index) => ({
          ...category,
          displayOrder: index,
        }));
        categoriesRef.current = confirmed;
        setCategories(confirmed);
        // "All products" lists Products in Category order: a visible view follows the confirmed order.
        rebuildAllProducts();
      },
      readAuthoritative: async () => {
        for (let attempt = 0; attempt < RECOVERY_READ_ATTEMPTS; attempt += 1) {
          if (selectedMenuIdRef.current !== menuId) {
            // Not on screen: nothing to apply, but the Backend must answer before the list counts as reconciled.
            await menuApi.listCategories(restaurantId, menuId);
            return;
          }
          const read = await loadCategories(menuId, undefined, { quiet: true });
          if (read.status === 'applied') {
            // The Category order the Backend answered may differ from the one "All products" was built with.
            rebuildAllProducts();
            return;
          }
          if (read.status === 'failed') throw read.error;
          // superseded: a newer read took over, or the User left -- look again
        }
        throw new Error('The Categories could not be reconciled.');
      },
    };
  }

  /** The Products of a Category. */
  function productOrderList(categoryId: string): OrderList {
    return {
      scope: categoryReorderScope(categoryId),
      isSelected: () => selectedCategoryIdRef.current === categoryId,
      write: (order) => menuApi.reorderProducts(restaurantId, categoryId, order),
      commit: (order) => {
        commitCatalogueOrder(order);
        if (selectedCategoryIdRef.current === categoryId) {
          setProducts((current) =>
            current ? applyOrder(current, order).map((product, index) => ({ ...product, displayOrder: index })) : current,
          );
        } else {
          rebuildAllProducts();
        }
      },
      readAuthoritative: async () => {
        for (let attempt = 0; attempt < RECOVERY_READ_ATTEMPTS; attempt += 1) {
          const settled = await trackCatalogueRead(async () => {
            const stamp = ++catalogueStampRef.current;
            if (selectedCategoryIdRef.current === categoryId) {
              const read = await loadProducts(categoryId, { force: true, quiet: true });
              if (read.status === 'applied') {
                reconcileCatalogueCategory(categoryId, read.data, stamp);
                return true;
              }
              if (read.status === 'failed') throw read.error;
              return false; // superseded: a newer read took over, or the User left -- look again
            }
            // Not on screen (another Category, or "All products" built from the snapshot): read THIS Category, put
            // its membership and order into the snapshot, and rebuild the "All products" view if that is shown.
            const rows = await menuApi.listProducts(restaurantId, categoryId);
            reconcileCatalogueCategory(categoryId, rows, stamp);
            rebuildAllProducts();
            return true;
          });
          if (settled) return;
        }
        throw new Error('The Products could not be reconciled.');
      },
    };
  }

  /**
   * The authoritative reload that follows a failed or uncertain write (or a write whose list was revisited before it
   * settled). The list stays locked until it succeeds; when it cannot be read the list says so and offers a Retry of
   * the READ -- the write is never repeated.
   */
  async function recoverOrder(list: OrderList) {
    const { scope } = list;
    const coordinator = reorderCoordinatorRef.current;
    recoveryListsRef.current.set(scope, list);
    setReorderPhase(scope, 'recovering');
    try {
      await list.readAuthoritative();
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      coordinator.failRecovery(scope);
      setReorderPhase(scope, 'recovery-failed');
      return;
    }
    coordinator.endRecovery(scope);
    recoveryListsRef.current.delete(scope);
    setReorderPhase(scope, null);
    // Only now is "the list was reloaded" true.
    const notice = pendingNoticeRef.current.get(scope) ?? null;
    pendingNoticeRef.current.delete(scope);
    if (notice) setNotice(scope, notice);
  }

  function handleRetryRecovery(scope: ReorderScope) {
    const list = recoveryListsRef.current.get(scope);
    if (!list || !reorderCoordinatorRef.current.retryRecovery(scope)) return;
    void recoverOrder(list);
  }

  async function submitOrder(list: OrderList, order: string[]) {
    const coordinator = reorderCoordinatorRef.current;
    const { scope } = list;
    const write = coordinator.begin(scope);
    if (!write) {
      if (coordinator.recoveryOf(scope)) {
        // The list on screen is an unreconciled guess: nothing is built on it.
        setOverlay(scope, null);
        return;
      }
      // A write of this list is still running: remember the newest order and send it when that write finishes.
      coordinator.enqueue(scope, order);
      return;
    }
    setReorderPhase(scope, 'saving');

    let failure: ReorderFailure | null = null;
    try {
      await list.write(order);
    } catch (error) {
      failure = classifyReorderFailure(error);
    }
    // Read before the lock is released: false when the User left the list while the write ran.
    const onScreen = coordinator.isCurrent(write);

    if (failure === 'unauthenticated') {
      coordinator.finish(write);
      redirectToLogin();
      return;
    }

    if (failure) {
      // Failed -- or unknown (a network failure may or may not have been applied). The optimistic order goes, the
      // queued order is never sent, and the list stays locked while the Backend's order is read, even if the User
      // is somewhere else by now.
      coordinator.dropQueued(scope);
      coordinator.finish(write);
      coordinator.startRecovery(scope);
      setOverlay(scope, null);
      pendingNoticeRef.current.set(
        scope,
        onScreen ? (failure === 'order-mismatch' ? t('menu.reorder.mismatch') : t('menu.reorder.failed')) : null,
      );
      await recoverOrder(list);
      return;
    }

    if (!onScreen && list.isSelected()) {
      // The User left this list and came back before the write settled: what is on screen was read while the write
      // was still running and may predate it. The list is read again now that the write is over.
      coordinator.finish(write);
      coordinator.startRecovery(scope);
      setOverlay(scope, null);
      pendingNoticeRef.current.set(scope, null);
      await recoverOrder(list);
      return;
    }

    // Confirmed: the authoritative data takes the order that was saved.
    list.commit(order);
    // A move made while the write ran goes out now -- as the next write, never as an overlapping one.
    const queued = onScreen ? coordinator.takeQueued(scope) : null;
    coordinator.finish(write);
    if (queued) {
      void submitOrder(list, queued);
      return;
    }
    setOverlay(scope, null);
    setReorderPhase(scope, null);
  }

  function handleReorderCategories(categoryIds: string[]) {
    const menuId = selectedMenuIdRef.current;
    if (!menuId) return;
    const scope = menuReorderScope(menuId);
    // A list whose last write is not reconciled yet is not reordered: the order on screen is not the Backend's.
    if (reorderCoordinatorRef.current.recoveryOf(scope)) return;
    setOverlay(scope, categoryIds);
    setNotice(scope, null);
    void submitOrder(categoryOrderList(menuId), categoryIds);
  }

  function handleReorderProducts(productIds: string[]) {
    const categoryId = selectedCategoryIdRef.current;
    if (!categoryId || categoryId === ALL_PRODUCTS) return;
    const scope = categoryReorderScope(categoryId);
    if (reorderCoordinatorRef.current.recoveryOf(scope)) return;
    setOverlay(scope, productIds);
    setNotice(scope, null);
    void submitOrder(productOrderList(categoryId), productIds);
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
    // The catalogue snapshot backs the "All products" view: the confirmed value goes into it as well -- as an edit a
    // full read that is still on its way replays, so no older answer can put the old value back.
    editCatalogue((products) =>
      products.map((product) => (product.id === productId ? { ...product, availability } : product)),
    );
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

  // Phase 6A-7: the scopes on screen, and the authoritative lists with the optimistic order laid over them. Hooks sit
  // above the early return below.
  const categoriesScope = selectedMenuId ? menuReorderScope(selectedMenuId) : null;
  const productsScope =
    selectedCategoryId && selectedCategoryId !== ALL_PRODUCTS ? categoryReorderScope(selectedCategoryId) : null;
  const categoriesOverlay = categoriesScope ? orderOverlay[categoriesScope] : undefined;
  const productsOverlay = productsScope ? orderOverlay[productsScope] : undefined;
  const displayCategories = useMemo(
    () => (categories && categoriesOverlay ? applyOrder(categories, categoriesOverlay) : categories),
    [categories, categoriesOverlay],
  );
  const displayProducts = useMemo(
    () => (products && productsOverlay ? applyOrder(products, productsOverlay) : products),
    [products, productsOverlay],
  );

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
  // Phase 6A-7: what each list on screen is doing about its order right now. Another list's state is never shown here.
  const categoriesPhase = categoriesScope ? (reorderPhases[categoriesScope] ?? null) : null;
  const productsPhase = productsScope ? (reorderPhases[productsScope] ?? null) : null;
  const visibleNotices = [categoriesScope, productsScope]
    .filter((scope): scope is ReorderScope => scope !== null && scope in orderNotices)
    .map((scope) => ({ scope, message: orderNotices[scope] }));
  const visibleRecoveryFailures = [categoriesScope, productsScope].filter(
    (scope): scope is ReorderScope => scope !== null && reorderPhases[scope] === 'recovery-failed',
  );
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

      {visibleNotices.map(({ scope, message }) => (
        <Alert key={`notice-${scope}`} variant="error">
          {message}
        </Alert>
      ))}
      {/* The saved order could not be read back: this list may not be what is saved, so its reordering stays off and
          the Retry reads it again -- it never repeats the write. */}
      {visibleRecoveryFailures.map((scope) => (
        <Alert key={`recovery-${scope}`} variant="error">
          <div className="flex items-center justify-between gap-4">
            <span>{t('menu.reorder.recoveryFailed')}</span>
            <Button variant="secondary" size="sm" onClick={() => handleRetryRecovery(scope)}>
              {t('common.retry')}
            </Button>
          </div>
        </Alert>
      ))}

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
          categories={displayCategories}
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
          reorderPhase={categoriesPhase}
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
          products={displayProducts}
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
          reorderPhase={productsPhase}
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
