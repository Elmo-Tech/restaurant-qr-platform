'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import { localizedName } from '../../../../../lib/i18n/localized-name';
import * as ordersApi from '../../../../../lib/orders/api';
import type {
  OrderDetail,
  OrderListItem,
  OrderStatus,
  OrderType,
} from '../../../../../lib/orders/types';
import { getAvailableTransitions } from '../../../../../lib/orders/transitions';
import {
  ORDERS_ACTION_TIMEOUT_MS,
  ORDERS_READ_TIMEOUT_MS,
  applyReadToChecks,
  classifyOrderActionError,
  pruneOrderFeedback,
  type OrderFeedback,
  type OrderPendingCheck,
  type ReadObservation,
} from '../../../../../lib/orders/handoff-recovery';
import { canShowSplit } from '../../../../../lib/orders/split-layout';
import { buildHandoffQueue, isHandoffStatus } from '../../../../../lib/orders/handoff-queue';
import {
  FOCUS_SETTLE_MS,
  NO_GUARD,
  acknowledgeGuard,
  actionHold,
  focusNeighbours,
  guardForStatusChange,
  handoffSequenceIds,
  releaseSettled,
  settlingGuard,
  type HandoffActionGuard,
  type HandoffFocusNotice,
} from '../../../../../lib/orders/handoff-focus';
import {
  handoffSearch,
  parseHandoffSearchParams,
  resolveHandoffBranch,
} from '../../../../../lib/orders/handoff-url';
import {
  countByStatus,
  countByType,
  countByView,
  effectiveSort,
  filterOrders,
  sortsForView,
  statusesForView,
  type OrdersSort,
  type OrdersView,
} from '../../../../../lib/orders/order-views';
import type { AuthContextBranch } from '../../../../../lib/auth/types';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { ReadErrorAlert } from '../../../../../components/staff/ReadErrorAlert';
import { Button } from '../../../../../components/ui/Button';
import { Card } from '../../../../../components/ui/Card';
import { OpenGuestMenuButton } from '../../../../../components/menu/OpenGuestMenuButton';
import { ChipGroup, type ChipOption } from '../../../../../components/ui/ChipGroup';
import { LoadingState } from '../../../../../components/ui/LoadingState';
import { PageHeader } from '../../../../../components/ui/PageHeader';
import type { OrderDetailSync } from './OrderDetailContent';
import { OrderDetailDialog, type OrderDetailDialogProps } from './OrderDetailDialog';
import { HandoffQueue } from './HandoffQueue';
import { HandoffFocusBar } from './HandoffFocusBar';
import { OrderDetailPane } from './OrderDetailPane';
import { ALL_BRANCHES, OrdersFilterBar } from './OrdersFilterBar';
import { orderTypeLabel } from './OrderTypeBadge';
import { OrdersQueue } from './OrdersQueue';

const POLL_INTERVAL_MS = 10_000;
const VIEWS: readonly OrdersView[] = ['active', 'completed', 'all'];
/** The tabs: the three Orders views plus the Phase 4.2 Handoff mode (`?view=handoff`). */
type OrdersTab = OrdersView | 'handoff';

/** Why a list read was requested: only a `reconcile` read is never dropped in favour of one already in flight. */
type ListReadReason = 'initial' | 'poll' | 'visible' | 'manual' | 'reconcile';
type ReadResult = 'ok' | 'failed' | 'stale';

const NO_ORDERS: ReadonlySet<string> = new Set();

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T>;
function without(set: ReadonlySet<string>, key: string): Set<string>;
function without(collection: Readonly<Record<string, unknown>> | ReadonlySet<string>, key: string) {
  if (collection instanceof Set) {
    const next = new Set(collection);
    next.delete(key);
    return next;
  }
  const next = { ...(collection as Record<string, unknown>) };
  delete next[key];
  return next;
}

/** Filters a deep link (the Dashboard's "needs attention") can open the workspace with. */
export interface OrdersInitialFilters {
  view?: OrdersView;
  status?: OrderStatus | null;
  sort?: OrdersSort;
  /**
   * Dashboard D2 entry Branch (`?branch=<id>`), already validated by the page against this Membership's Branches
   * (`readBranchParam`). Entry hint only, see `lib/staff/branch-scope-url.ts`; Handoff mode keeps its own parser.
   */
  branchId?: string | null;
}

export interface OrdersWorkspaceProps {
  restaurantId: string;
  /** Already scoped to this Membership's authorized Branches by `/auth/me`. */
  branches: AuthContextBranch[];
  permissions: string[];
  /** The Restaurant's CURRENT logo (not part of any Order snapshot), shown only on the printed receipt header. */
  restaurantLogoUrl?: string | null;
  /** Deep link from the Dashboard (`?order=`): opens that Order's detail on load. */
  initialOrderId?: string | null;
  /** Deep link filters (`?status=`, `?sort=`). */
  initialFilters?: OrdersInitialFilters;
}

/**
 * FT-5/FT-7B: the Staff Orders workspace. Section 27 (FT-5): no
 * WebSocket/SSE infrastructure -- a manual Refresh button plus a lightweight
 * ~10s poll while the tab is visible (paused via `document.visibilityState`
 * so a backgrounded tab does not keep hammering the Backend). `requestRef`
 * guards against a stale response landing after a newer refresh/filter
 * change already started (mirrors `TablesWorkspace`'s identical pattern).
 *
 * FT-7B: Active / Completed / All views, plus Order type, status, and search
 * filters, are applied CLIENT-SIDE over the already-loaded Orders (no API or
 * pagination change). Only the Branch filter stays a server-side query
 * parameter, exactly as before. All filter state lives here, so a background
 * poll replaces only the Orders data and never resets a filter, the selected
 * tab, or an open Order.
 */
export function OrdersWorkspace({
  restaurantId,
  branches,
  permissions,
  restaurantLogoUrl = null,
  initialOrderId = null,
  initialFilters = {},
}: OrdersWorkspaceProps) {
  const { t, locale, formatDateTime, formatTime } = useStaffI18n();
  // Order DTOs carry the default-locale Branch name; the Staff language's own
  // name comes from the Memberships' Branch list (falls back to the DTO name).
  function withBranchLabel<T extends { branch: { id: string; name: string } }>(order: T): T {
    const known = branches.find((branch) => branch.id === order.branch.id);
    return known
      ? { ...order, branch: { ...order.branch, name: localizedName(known, locale) } }
      : order;
  }
  // Phase 4.2: Handoff mode and (only there) the Branch scope and the open order live in the URL
  // (`?view=handoff&branch=<id>&order=<id>`), so a deep link and the browser's Back / Forward restore
  // the scope together with the order that was open in it. Every value is validated
  // (`parseHandoffSearchParams`; a Branch must also be one of this Membership's own).
  // The Active / Completed / All views keep their local state exactly as before.
  const searchParams = useSearchParams();
  const urlState = parseHandoffSearchParams(searchParams);
  const handoff = urlState.handoff;
  const urlOrderId = urlState.orderId;
  const [branchFilter, setBranchFilter] = useState<string>(() =>
    urlState.handoff
      ? (resolveHandoffBranch(urlState.branchId, branches) ?? ALL_BRANCHES)
      : (resolveHandoffBranch(initialFilters.branchId ?? null, branches) ?? ALL_BRANCHES),
  );
  const [orders, setOrders] = useState<OrderListItem[] | null>(null);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // When the list on screen was last read successfully: the freshness pill and the failed-refresh copy.
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);

  const [view, setView] = useState<OrdersView>(initialFilters.view ?? 'active');
  const [typeFilter, setTypeFilter] = useState<OrderType | null>(null);
  const [statusFilter, setStatusFilter] = useState<OrderStatus | null>(
    initialFilters.status ?? null,
  );
  const [search, setSearch] = useState('');
  // `null` = no explicit choice: the view's own default applies (Active ->
  // priority, Completed/All -> newest). An explicit pick or `?sort=` deep
  // link wins wherever the view offers it -- see `effectiveSort`.
  const [sort, setSort] = useState<OrdersSort | null>(initialFilters.sort ?? null);
  const appliedSort = effectiveSort(view, sort);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  // Distinguishes revisits to the same order from the earlier selection (A → B → A).
  const [selectionGeneration, setSelectionGeneration] = useState(0);
  const selectionGenerationRef = useRef(0);
  const [orderDetail, setOrderDetail] = useState<OrderDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  // Whether the detail on screen is the authoritative latest state. While a
  // re-read runs it is 'refreshing', and 'unverified' if that read failed: in
  // both cases mutating actions stay disabled until a read succeeds.
  const [detailSync, setDetailSync] = useState<OrderDetailSync>('current');
  // Phase 4.1: orders with a write in flight, orders whose shown state is known
  // to be out of date (a conflict, or a write whose outcome is unknown) and the
  // per-order feedback. All three are keyed by order id, NOT by the open
  // detail, so switching away from an order and back never loses or re-enables
  // anything while its write is unresolved.
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(NO_ORDERS);
  const [pendingChecks, setPendingChecks] = useState<Record<string, OrderPendingCheck>>({});
  const [feedback, setFeedback] = useState<Record<string, OrderFeedback>>({});
  // Focus returns here (the Order card that opened the detail) when it closes.
  const detailTriggerRef = useRef<HTMLElement | null>(null);
  // Set by `closeDetail`, consumed once the detail has unmounted (see the
  // focus-return effect below).
  const focusReturnRef = useRef<{ trigger: HTMLElement | null; orderId: string } | null>(null);
  // Fallback focus target (the page title) when the opening card is gone.
  const pageTitleRef = useRef<HTMLSpanElement>(null);

  const mountedRef = useRef(false);
  // Bumped on a Branch change and on unmount: an older list read is discarded.
  const generationRef = useRef(0);
  const branchRef = useRef<string>(branchFilter);
  // Every read (list or detail) gets a number; a pending check needs a read numbered after it.
  const readSeqRef = useRef(0);
  const listInFlightRef = useRef<{ seq: number; promise: Promise<ReadResult> } | null>(null);
  const listQueuedRef = useRef<Promise<ReadResult> | null>(null);
  const ordersRef = useRef<OrderListItem[] | null>(null);
  // Synchronous truth for guards: the state above can be a render behind a second tap.
  const locksRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<Record<string, OrderPendingCheck>>({});
  const selectedIdRef = useRef<string | null>(null);
  const detailRef = useRef<OrderDetail | null>(null);
  const syncRef = useRef<OrderDetailSync>('current');
  // Drops a detail response that lands after the Staff member closed or
  // switched to another Order, or after a newer read (or a settled write) began.
  const detailRequestRef = useRef(0);
  // The Order whose detail READ is in flight from `openOrder`: a second
  // open/Retry for it (double click, StrictMode, a re-sent deep link) joins
  // that read instead of starting a duplicate.
  const pendingDetailReadRef = useRef<string | null>(null);
  // The Order whose detail READ is running right now (any reason): a background
  // trigger joins it instead of sending another; only a read that must start
  // after a failed write is sent regardless.
  const detailReadRef = useRef<{ orderId: string } | null>(null);

  // Phase 1 PR 2: split (queue + non-modal detail pane) only when THIS
  // workspace's measured width -- what is left beside the sidebar and page
  // gutters -- fits both panels; otherwise the focused dialog as before.
  // Measured before paint so a deep-linked Order never flashes as a dialog.
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [isSplit, setIsSplit] = useState(false);

  // Phase 4.3 One-task Focus: Handoff mode below the split width shows ONE order, its queue position and
  // Previous / Next. The selection, the detail reads and the one guarded write are the same ones the split
  // uses; this only adds (a) a pause on the focused order's action after a step or a status change, (b) the
  // explanation when someone else changed the order, and (c) a tap-time check that a late gesture cannot reach
  // an order other than the one it was drawn for. Desktop split behaviour is untouched (`focusModeRef`).
  const focusModeRef = useRef(false);
  const [focusGuard, setFocusGuard] = useState<HandoffActionGuard>(NO_GUARD);
  const [focusNotice, setFocusNotice] = useState<HandoffFocusNotice | null>(null);
  const [focusSequence, setFocusSequence] = useState<readonly string[]>([]);
  const focusGuardRef = useRef<HandoffActionGuard>(NO_GUARD);
  const focusGenerationRef = useRef(0);
  const focusTimerRef = useRef<number | null>(null);
  // The neighbours of the order in focus as of the latest render: what Previous / Next resolve to at tap time.
  const focusNeighboursRef = useRef<{ orderId: string | null; previousId: string | null; nextId: string | null }>({
    orderId: null,
    previousId: null,
    nextId: null,
  });
  // Orders whose status THIS person's own successful write just changed: tells "I did it" from "someone else did".
  const ownMovesRef = useRef<Map<string, OrderStatus>>(new Map());
  useEffect(() => {
    focusModeRef.current = handoff && !isSplit;
  });
  useLayoutEffect(() => {
    const element = workspaceRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = (width: number) => setIsSplit(canShowSplit(width));
    measure(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function commitDetail(next: OrderDetail | null) {
    const previous = detailRef.current;
    detailRef.current = next;
    setOrderDetail(next);
    // The focused order's status changed while it was in focus (not a different order being loaded).
    if (focusModeRef.current && previous && next && previous.id === next.id && previous.status !== next.status) {
      noteFocusedStatusChange(previous, next);
    }
  }
  function commitFocusGuard(next: HandoffActionGuard) {
    focusGuardRef.current = next;
    setFocusGuard(next);
  }
  function clearFocusTimer() {
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = null;
  }
  /** A short pause on the order's action (and on Previous / Next); it lifts itself. */
  function beginSettling(orderId: string) {
    clearFocusTimer();
    commitFocusGuard(settlingGuard(orderId, Date.now()));
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      if (mountedRef.current) commitFocusGuard(releaseSettled(focusGuardRef.current, Date.now()));
    }, FOCUS_SETTLE_MS + 25);
  }
  function resetFocusFeedback() {
    clearFocusTimer();
    commitFocusGuard(NO_GUARD);
    setFocusNotice(null);
  }
  function noteFocusedStatusChange(previous: OrderDetail, next: OrderDetail) {
    const own = ownMovesRef.current.get(next.id) === next.status;
    ownMovesRef.current.delete(next.id);
    const generation = ++focusGenerationRef.current;
    const { guard, notice } = guardForStatusChange({
      orderId: next.id,
      own,
      hasAction: getAvailableTransitions(next.status, permissions, next.type).length > 0,
      generation,
      now: Date.now(),
    });
    if (guard.kind === 'settling') beginSettling(next.id);
    else {
      clearFocusTimer();
      commitFocusGuard(guard);
    }
    setFocusNotice(notice ? { orderId: next.id, from: previous.status, to: next.status, generation } : null);
  }
  function commitSync(next: OrderDetailSync) {
    syncRef.current = next;
    setDetailSync(next);
  }
  /** Any detail READ still in flight can no longer be trusted (a write settled, or another order opened). */
  function invalidateDetailReads() {
    detailRequestRef.current += 1;
    pendingDetailReadRef.current = null;
    detailReadRef.current = null;
  }

  /** Applies one read (list or detail) to every pending check it can answer. */
  const applyObservation = useCallback((observation: ReadObservation) => {
    const update = applyReadToChecks(pendingRef.current, observation);
    pendingRef.current = update.pending;
    setPendingChecks(update.pending);
    const stillPending = new Set(Object.keys(update.pending));
    setFeedback((current) => {
      const next = { ...current };
      for (const orderId of update.clear) delete next[orderId];
      Object.assign(next, update.feedback);
      return pruneOrderFeedback(next, observation.statuses, stillPending);
    });
  }, []);

  const runListRead = useCallback(
    (generation: number, branch: string): Promise<ReadResult> => {
      const seq = ++readSeqRef.current;
      const startedAt = Date.now();
      const promise = (async (): Promise<ReadResult> => {
        setIsRefreshing(true);
        try {
          // Bounded: a hung read would otherwise hold the single in-flight slot and stop every later poll.
          const list = await ordersApi.listOrders(
            restaurantId,
            { branchId: branch === ALL_BRANCHES ? undefined : branch },
            { signal: AbortSignal.timeout(ORDERS_READ_TIMEOUT_MS) },
          );
          if (generationRef.current !== generation) return 'stale';
          ordersRef.current = list;
          setOrders(list);
          setOrdersError(null);
          setLoadedAt(new Date());
          applyObservation({
            seq,
            startedAt,
            statuses: new Map(list.map((order) => [order.id, order.status])),
            covers: (check) => branch === ALL_BRANCHES || check.branchId === branch,
          });
          return 'ok';
        } catch (error) {
          if (generationRef.current !== generation) return 'stale';
          if (isUnauthenticatedError(error)) {
            redirectToLogin();
            return 'failed';
          }
          // The last loaded list stays on screen, labelled as out of date.
          setOrdersError(describeError(error));
          return 'failed';
        } finally {
          if (listInFlightRef.current?.seq === seq) listInFlightRef.current = null;
          if (generationRef.current === generation && !listQueuedRef.current) setIsRefreshing(false);
        }
      })();
      listInFlightRef.current = { seq, promise };
      return promise;
    },
    [restaurantId, applyObservation],
  );

  /**
   * The single entry point for list reads: at most one in flight, plus at most
   * one fresh read queued behind it. A `reconcile` read (asked for after a
   * failed or conflicting write) is never answered by a read that started
   * earlier; a poll, a tab-visible refetch or a manual refresh joins it.
   */
  const requestListRead = useCallback(
    (reason: ListReadReason): Promise<ReadResult> => {
      const generation = generationRef.current;
      const branch = branchRef.current;
      if (listQueuedRef.current) return listQueuedRef.current;
      const inFlight = listInFlightRef.current;
      if (!inFlight) return runListRead(generation, branch);
      if (reason !== 'reconcile') return inFlight.promise;
      const queued: Promise<ReadResult> = inFlight.promise.then((): ReadResult | Promise<ReadResult> => {
        if (listQueuedRef.current === queued) listQueuedRef.current = null;
        if (generationRef.current !== generation) return 'stale';
        return runListRead(generation, branch);
      });
      listQueuedRef.current = queued;
      return queued;
    },
    [runListRead],
  );

  // Ends the workspace session: nothing still in flight may touch the next one.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
      generationRef.current += 1;
      listInFlightRef.current = null;
      listQueuedRef.current = null;
      locksRef.current = new Set();
      detailRequestRef.current += 1;
      pendingDetailReadRef.current = null;
      detailReadRef.current = null;
    };
  }, []);

  // First load of a Branch scope, the ~10s poll (visible tab only) and "tab visible again".
  useEffect(() => {
    void requestListRead('initial');
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void requestListRead('poll');
    }, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void requestListRead('visible');
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [branchFilter, requestListRead]);

  // Dashboard deep link (`?order=`): open the detail at once -- the same
  // focused loading / error / detail flow (and the same Close) as a card.
  useEffect(() => {
    if (!initialOrderId) return;
    queueMicrotask(() => void openOrder(initialOrderId));
    // openOrder is re-created every render; only the deep link decides when this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOrderId, restaurantId]);

  // Phase 4.2: the URL decides which order Handoff mode shows. A user action
  // opens / closes the order itself and then pushes the URL, so by the time this
  // runs the selection already matches; it only does work for history
  // navigation (Back / Forward) and for a deep link on load. It reads the real
  // `window.location`, not the router hook: two quick history steps can leave
  // the hook's value unchanged between two renders, but the location is always
  // what the browser is showing. `popstate` covers exactly those steps.
  const wasHandoffRef = useRef(handoff);
  const syncSelectionRef = useRef<() => void>(() => {});
  useEffect(() => {
    syncSelectionRef.current = () => {
      const state = parseHandoffSearchParams(new URLSearchParams(window.location.search));
      const wasHandoff = wasHandoffRef.current;
      wasHandoffRef.current = state.handoff;
      if (!state.handoff) {
        // Left Handoff mode (tab or Back): its selection goes with it.
        if (wasHandoff && selectedIdRef.current !== null) closeDetail();
        return;
      }
      // The entry's Branch scope first (this closes an open order of another Branch), then its order.
      const wantedBranch = resolveHandoffBranch(state.branchId, branches) ?? ALL_BRANCHES;
      if (wantedBranch !== branchRef.current) selectBranch(wantedBranch);
      if (state.orderId === null) {
        if (selectedIdRef.current !== null) closeDetail();
      } else if (selectedIdRef.current !== state.orderId) {
        detailTriggerRef.current = null;
        void openOrder(state.orderId);
      }
    };
  });
  useEffect(() => {
    queueMicrotask(() => syncSelectionRef.current());
  }, [handoff, urlOrderId, urlState.branchId]);
  useEffect(() => {
    const onPopState = () => syncSelectionRef.current();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function pushHandoffUrl(target: { handoff: boolean; orderId: string | null; branchId?: string | null }) {
    const scope = branchRef.current === ALL_BRANCHES ? null : branchRef.current;
    const next = handoffSearch(window.location.search, {
      ...target,
      branchId: target.branchId !== undefined ? target.branchId : scope,
    });
    if (next === window.location.search) return;
    window.history.pushState(null, '', next === '' ? window.location.pathname : next);
  }

  /** The user closed the open order (or it had to close): in Handoff mode the URL follows. */
  function closeSelected() {
    // The native history update can be ahead of useSearchParams during a fast open / step / close.
    const currentUrl = parseHandoffSearchParams(new URLSearchParams(window.location.search));
    closeDetail();
    if (currentUrl.handoff && currentUrl.orderId !== null) pushHandoffUrl({ handoff: true, orderId: null });
  }

  /**
   * A new Branch scope starts clean and synchronously: a response for the
   * previous scope can never land in this one. A pending check for an order of
   * another Branch is kept (it resolves when a read covers that Branch again).
   */
  function selectBranch(next: string) {
    if (next === branchRef.current) return;
    generationRef.current += 1;
    listInFlightRef.current = null;
    listQueuedRef.current = null;
    branchRef.current = next;
    // A selected Order that belongs to a different Branch than the one now shown is closed.
    const selected = selectedIdRef.current;
    if (selected !== null && next !== ALL_BRANCHES) {
      const branchOfSelected =
        detailRef.current?.branch.id ?? ordersRef.current?.find((order) => order.id === selected)?.branch.id;
      if (branchOfSelected && branchOfSelected !== next) closeDetail();
    }
    ordersRef.current = null;
    setOrders(null);
    setOrdersError(null);
    setLoadedAt(null);
    setIsRefreshing(false);
    setBranchFilter(next);
  }

  /**
   * A Branch change made by the user. In Handoff mode it is a history entry of its own that carries the scope and
   * the order still open in it (an order of another Branch was just closed), so Back restores both together.
   */
  function changeBranch(next: string) {
    selectBranch(next);
    if (handoff) {
      pushHandoffUrl({ handoff: true, orderId: selectedIdRef.current, branchId: next === ALL_BRANCHES ? null : next });
    }
  }

  async function openOrder(orderId: string) {
    if (pendingDetailReadRef.current === orderId) return;
    if (selectedIdRef.current !== orderId) {
      selectionGenerationRef.current += 1;
      setSelectionGeneration(selectionGenerationRef.current);
    }
    // One-task Focus: a different order in focus starts with a pause on its action (a tap aimed at the previous one).
    if (focusModeRef.current && selectedIdRef.current !== orderId) {
      setFocusNotice(null);
      beginSettling(orderId);
    }
    pendingDetailReadRef.current = orderId;
    const requestId = ++detailRequestRef.current;
    selectedIdRef.current = orderId;
    setSelectedOrderId(orderId);
    commitDetail(null);
    setDetailError(null);
    commitSync('current');
    const seq = ++readSeqRef.current;
    const startedAt = Date.now();
    detailReadRef.current = { orderId };
    try {
      const detail = await ordersApi.getOrderDetail(restaurantId, orderId, {
        signal: AbortSignal.timeout(ORDERS_READ_TIMEOUT_MS),
      });
      if (detailRequestRef.current !== requestId) return;
      commitDetail(detail);
      observeDetail(detail, seq, startedAt);
      widenScopeForHandoffOrder(detail);
    } catch (error) {
      if (detailRequestRef.current !== requestId) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setDetailError(describeError(error));
    } finally {
      // Only this read's own completion releases the guard (a newer read owns it otherwise).
      if (detailRequestRef.current === requestId) {
        pendingDetailReadRef.current = null;
        detailReadRef.current = null;
      }
    }
  }

  /**
   * Handoff only: an order the URL names that lies outside the Branch scope the URL names (a hand-edited link; our
   * own history entries always pair them) would be open beside a queue that does not list it. The scope widens to
   * all of the member's branches and the entry is rewritten, so the order and the queue agree.
   */
  function widenScopeForHandoffOrder(detail: OrderDetail) {
    const scope = branchRef.current;
    if (scope === ALL_BRANCHES || detail.branch.id === scope) return;
    const url = parseHandoffSearchParams(new URLSearchParams(window.location.search));
    if (!url.handoff || url.orderId !== detail.id) return;
    selectBranch(ALL_BRANCHES);
    window.history.replaceState(
      null,
      '',
      handoffSearch(window.location.search, { handoff: true, orderId: detail.id, branchId: null }),
    );
  }

  /** A detail read answers only the order it read. */
  function observeDetail(detail: OrderDetail, seq: number, startedAt: number) {
    applyObservation({
      seq,
      startedAt,
      statuses: new Map([[detail.id, detail.status]]),
      covers: (check) => check.orderId === detail.id,
    });
  }

  /**
   * Re-READ the selected Order while the current detail and any explanation stay
   * on screen. Actions stay disabled until the real status arrives, and a status
   * change is never repeated -- the Staff member decides again against the fresh
   * state. Used after a conflict or an unknown outcome (`fresh`: the read must
   * start now, even if an older one is running), when a list poll showed a
   * different status than the detail, and by the pane's read-only Retry.
   */
  async function reconcileSelectedOrder(orderId: string, fresh = false) {
    if (selectedIdRef.current !== orderId) return;
    if (!fresh && detailReadRef.current?.orderId === orderId) return;
    const requestId = ++detailRequestRef.current;
    pendingDetailReadRef.current = null;
    const seq = ++readSeqRef.current;
    const startedAt = Date.now();
    detailReadRef.current = { orderId };
    commitSync('refreshing');
    try {
      const detail = await ordersApi.getOrderDetail(restaurantId, orderId, {
        signal: AbortSignal.timeout(ORDERS_READ_TIMEOUT_MS),
      });
      if (detailRequestRef.current !== requestId) return;
      commitDetail(detail);
      setDetailError(null);
      commitSync('current');
      observeDetail(detail, seq, startedAt);
    } catch (error) {
      if (detailRequestRef.current !== requestId) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      if (detailRef.current === null) {
        // This read replaced the one that was loading the detail: show its failure with the dialog's own Retry.
        setDetailError(describeError(error));
        commitSync('current');
        return;
      }
      // The detail on screen is now known to be outdated: say so instead of
      // claiming "showing the latest state", and keep its actions disabled.
      commitSync('unverified');
    } finally {
      if (detailRequestRef.current === requestId) detailReadRef.current = null;
    }
  }

  // Compare each NEW list (poll, refresh, post-write reload) once against the
  // open detail. Skipped while a write or a re-read is in flight: those land
  // their own authoritative state, and the comparison runs once they settle.
  const reconciledOrdersRef = useRef<OrderListItem[] | null>(null);
  useEffect(() => {
    if (!orders || !orderDetail || orderDetail.id !== selectedOrderId) return;
    if (busyIds.has(orderDetail.id) || detailSync === 'refreshing') return;
    if (reconciledOrdersRef.current === orders) return;
    reconciledOrdersRef.current = orders;
    const listed = orders.find((order) => order.id === orderDetail.id);
    if (!listed || listed.status === orderDetail.status) return;
    const orderId = orderDetail.id;
    queueMicrotask(() => void reconcileSelectedOrder(orderId));
    // reconcileSelectedOrder is re-created every render; the data deps decide when this runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, orderDetail, selectedOrderId, busyIds, detailSync]);

  /**
   * Closing invalidates any outstanding detail READ (its response is dropped
   * by `detailRequestRef`), so a slow read can never reopen the detail. A
   * pending write for the order is NOT affected: it keeps its lock and check.
   */
  function closeDetail() {
    invalidateDetailReads();
    resetFocusFeedback();
    const closing = selectedIdRef.current;
    if (selectedOrderId !== null) {
      focusReturnRef.current = { trigger: detailTriggerRef.current, orderId: selectedOrderId };
    }
    detailTriggerRef.current = null;
    selectedIdRef.current = null;
    commitSync('current');
    setSelectedOrderId(null);
    commitDetail(null);
    setDetailError(null);
    // A settled notice has served its purpose; one that explains an unresolved write stays for the next time the order opens.
    if (closing !== null && !pendingRef.current[closing]) {
      setFeedback((current) => without(current, closing));
    }
  }

  // Focus return runs after the detail has unmounted (and the dialog released
  // its focus guard): the card that opened it; else the same Order's card if a
  // poll or a status change re-mounted it; else -- the card was filtered out,
  // or a Dashboard deep link opened the detail with no card -- the page title.
  useEffect(() => {
    if (selectedOrderId !== null) return;
    const pending = focusReturnRef.current;
    if (!pending) return;
    focusReturnRef.current = null;
    if (pending.trigger?.isConnected) {
      pending.trigger.focus();
      return;
    }
    const card = workspaceRef.current?.querySelector<HTMLElement>(
      `[data-order-id="${CSS.escape(pending.orderId)}"]`,
    );
    (card ?? pageTitleRef.current)?.focus();
  }, [selectedOrderId]);

  /**
   * One status change, with the status we saw as `expectedStatus`. The write is
   * made at most once: it is never replayed, automatically or by a retry. If the
   * answer is a conflict (`ORDER_STATUS_CHANGED` or `ORDER_INVALID_TRANSITION`) or
   * NO answer (timeout, network failure, 408, 5xx), the order is blocked until a
   * read that starts afterwards reports its real state; an unchanged status after
   * an unknown outcome is never taken as proof that the write did not happen.
   * Everything here is keyed by order id, so closing the detail or opening another
   * order while the write is pending changes nothing about what happens to it.
   */
  async function handleTransition(to: OrderStatus, shown?: { orderId: string; status: OrderStatus }) {
    const detail = detailRef.current;
    if (!detail || detail.id !== selectedIdRef.current) return;
    const orderId = detail.id;
    // One-task Focus: the tap is for the order AND the status the button was drawn for, and not for a screen that
    // is still pausing or waiting for "Continue". A late gesture is dropped, never re-aimed at another order.
    if (shown && (shown.orderId !== orderId || shown.status !== detail.status)) return;
    if (focusModeRef.current && actionHold(focusGuardRef.current, orderId, Date.now()) !== null) return;
    if (locksRef.current.has(orderId) || pendingRef.current[orderId] || syncRef.current !== 'current') return;
    if (!getAvailableTransitions(detail.status, permissions, detail.type).some((option) => option.to === to)) return;

    locksRef.current.add(orderId);
    const expectedStatus = detail.status;
    setBusyIds((current) => new Set(current).add(orderId));
    setFeedback((current) => without(current, orderId));
    try {
      let updated: OrderDetail;
      try {
        updated = await ordersApi.updateOrderStatus(
          restaurantId,
          orderId,
          { expectedStatus, status: to },
          { signal: AbortSignal.timeout(ORDERS_ACTION_TIMEOUT_MS) },
        );
      } catch (error) {
        const failure = classifyOrderActionError(error);
        if (failure === 'unauthenticated') {
          redirectToLogin();
          return;
        }
        if (!mountedRef.current) return;
        if (failure === 'denied' || failure === 'rejected') {
          // Definitely not applied: the shown state is still right, so the order stays actionable.
          setFeedback((current) => ({
            ...current,
            [orderId]: { kind: 'failed', status: expectedStatus, message: describeError(error) },
          }));
          return;
        }
        // 'conflict' | 'unknown': blocked until a read that starts after this point answers for the order.
        pendingRef.current = {
          ...pendingRef.current,
          [orderId]: {
            orderId,
            branchId: detail.branch.id,
            from: expectedStatus,
            to,
            kind: failure,
            afterRead: readSeqRef.current,
            recordedAt: Date.now(),
          },
        };
        setPendingChecks(pendingRef.current);
        setFeedback((current) => ({
          ...current,
          [orderId]: { kind: failure === 'conflict' ? 'conflict' : 'checking', status: expectedStatus },
        }));
        if (selectedIdRef.current === orderId) void reconcileSelectedOrder(orderId, true);
        void requestListRead('reconcile');
        return;
      }
      if (!mountedRef.current) return;
      setOrders((previous) =>
        previous === null
          ? previous
          : previous.map((order) => (order.id === updated.id ? { ...order, status: updated.status } : order)),
      );
      // The answer is authoritative for this order even if the Staff member left it and came back meanwhile;
      // a detail read that started before it settled can no longer overwrite it.
      if (selectedIdRef.current === orderId) {
        invalidateDetailReads();
        ownMovesRef.current.set(orderId, updated.status);
        commitDetail(updated);
        setDetailError(null);
        commitSync('current');
      }
      // A list read that started before the write settled must not leave the old status on a card.
      void requestListRead('reconcile');
    } finally {
      locksRef.current.delete(orderId);
      ownMovesRef.current.delete(orderId);
      if (mountedRef.current) setBusyIds((current) => without(current, orderId));
    }
  }

  function changeView(next: OrdersView) {
    setView(next);
    // A status that does not belong to the new view can never match -- clear it.
    if (statusFilter !== null && !statusesForView(next).includes(statusFilter)) {
      setStatusFilter(null);
    }
  }

  function changeTab(next: OrdersTab) {
    if (next === 'handoff') {
      pushHandoffUrl({ handoff: true, orderId: null });
      return;
    }
    if (handoff) pushHandoffUrl({ handoff: false, orderId: null });
    changeView(next);
  }

  function clearFilters() {
    setTypeFilter(null);
    setStatusFilter(null);
    setSearch('');
    selectBranch(ALL_BRANCHES);
  }

  const hasActiveFilters =
    typeFilter !== null ||
    statusFilter !== null ||
    search.trim() !== '' ||
    branchFilter !== ALL_BRANCHES;

  const counts = useMemo(() => countByView(orders ?? []), [orders]);
  // Counts for the Type/Status chips: the current view + search applied,
  // but never the chips' own filters -- so picking a Type never makes its
  // sibling Status counts (or vice versa) disappear.
  const countableOrders = useMemo(
    () => filterOrders(orders ?? [], { view, type: null, status: null, search }),
    [orders, view, search],
  );
  const typeCounts = useMemo(() => countByType(countableOrders), [countableOrders]);
  const statusCounts = useMemo(() => countByStatus(countableOrders), [countableOrders]);
  const visibleOrders = useMemo(
    () =>
      filterOrders(orders ?? [], {
        view,
        type: typeFilter,
        status: statusFilter,
        search,
        sort: appliedSort,
      }),
    [orders, view, typeFilter, statusFilter, search, appliedSort],
  );
  const handoffQueue = useMemo(() => (orders === null ? null : buildHandoffQueue(orders)), [orders]);
  const canChangeHandoff = permissions.includes('orders.markServed');
  const uncertainIds = useMemo(() => new Set(Object.keys(pendingChecks)), [pendingChecks]);
  const span = useMemo(() => {
    if (visibleOrders.length === 0) return null;
    let first = visibleOrders[0].createdAt;
    let last = visibleOrders[0].createdAt;
    for (const order of visibleOrders) {
      if (order.createdAt < first) first = order.createdAt;
      if (order.createdAt > last) last = order.createdAt;
    }
    return { first, last };
  }, [visibleOrders]);

  const viewChipOptions: ChipOption<OrdersTab>[] = [
    ...VIEWS.map((option) => ({
      value: option,
      label: t(`orders.view.${option}` as const),
      count: orders !== null ? counts[option] : undefined,
    })),
    {
      value: 'handoff' as const,
      label: t('orders.view.handoff'),
      count: handoffQueue !== null ? handoffQueue.total : undefined,
    },
  ];

  // The list side: identical in both layouts, only the card arrangement differs.
  const queueContent = handoff ? (
    <HandoffQueue
      queue={
        handoffQueue === null
          ? null
          : {
              ...handoffQueue,
              groups: [
                { ...handoffQueue.groups[0], orders: handoffQueue.groups[0].orders.map(withBranchLabel) },
                { ...handoffQueue.groups[1], orders: handoffQueue.groups[1].orders.map(withBranchLabel) },
              ],
            }
      }
      stale={ordersError !== null}
      loadedAt={loadedAt}
      permissions={permissions}
      readOnly={!canChangeHandoff}
      invalidOrderLink={urlState.invalidOrder}
      uncertainIds={uncertainIds}
      layout={isSplit ? 'column' : 'grid'}
      selectedOrderId={selectedOrderId}
      branches={branches}
      branchId={branchFilter}
      onBranchChange={changeBranch}
      onOpen={(order, trigger) => {
        detailTriggerRef.current = trigger;
        void openOrder(order.id);
        pushHandoffUrl({ handoff: true, orderId: order.id });
      }}
    />
  ) : (
    <>
      {orders === null && !ordersError ? <LoadingState label={t('orders.loading')} /> : null}

      {orders !== null && visibleOrders.length === 0 ? (
        <EmptyState
          view={view}
          typeFilter={typeFilter}
          hasActiveFilters={hasActiveFilters}
          hasAnyOrders={orders.length > 0}
          onClear={clearFilters}
        />
      ) : null}

      {span ? (
        <p className="text-sm text-muted-foreground">
          {t('orders.summary', {
            count: visibleOrders.length,
            first: formatDateTime(span.first),
            last: formatDateTime(span.last),
          })}
        </p>
      ) : null}

      {visibleOrders.length > 0 ? (
        <OrdersQueue
          orders={visibleOrders.map(withBranchLabel)}
          grouped={view === 'active' && appliedSort === 'priority'}
          permissions={permissions}
          layout={isSplit ? 'column' : 'grid'}
          selectedOrderId={isSplit ? selectedOrderId : null}
          onOpen={(order, trigger) => {
            detailTriggerRef.current = trigger;
            void openOrder(order.id);
          }}
        />
      ) : null}
    </>
  );

  // ONE set of detail props for both surfaces (split pane / focused dialog):
  // same selection, authoritative detail, sync state, permissions-derived
  // transitions and the single `handleTransition` mutation path -- so
  // switching layout while an Order is open changes only the presentation.
  const selectedPending = selectedOrderId ? pendingChecks[selectedOrderId] : undefined;
  const selectedFeedback = selectedOrderId ? feedback[selectedOrderId] : undefined;
  const selectedBusy = selectedOrderId ? busyIds.has(selectedOrderId) : false;
  // While a check is pending the detail on screen is not trusted, even if the last
  // read succeeded: it reads as "unverified" (the read-only Retry re-checks it).
  const effectiveSync: OrderDetailSync =
    detailSync === 'refreshing' ? 'refreshing' : selectedPending || detailSync === 'unverified' ? 'unverified' : 'current';

  // The status as the Staff member sees it: a delivered order reads "Delivered", not "Served".
  const statusLabel = (status: OrderStatus, type: OrderType | undefined) =>
    t(type === 'DELIVERY' && status === 'SERVED' ? 'orders.status.DELIVERED' : (`orders.status.${status}` as const));
  function feedbackNotice(item: OrderFeedback): { text: string; variant: 'error' | 'info' | 'success' | 'warning' } {
    const status = statusLabel(item.status, orderDetail?.type);
    switch (item.kind) {
      case 'conflict':
        return { text: t('orders.recovery.conflict'), variant: 'warning' };
      case 'conflictResolved':
        return { text: t('orders.transitionStale'), variant: 'warning' };
      case 'checking':
        return { text: t('orders.recovery.checking'), variant: 'warning' };
      case 'stillSame':
        return {
          text: t('orders.recovery.stillSame', { status, time: formatTime(new Date(item.observedAt ?? Date.now())) }),
          variant: 'warning',
        };
      case 'applied':
        return { text: t('orders.recovery.applied', { status }), variant: 'success' };
      case 'changedElsewhere':
        return { text: t('orders.recovery.changedElsewhere', { status }), variant: 'warning' };
      case 'unconfirmed':
        return { text: t('orders.recovery.unconfirmed', { status }), variant: 'warning' };
      case 'gone':
        return { text: t('orders.recovery.gone'), variant: 'info' };
      case 'failed':
        return { text: item.message ?? t('orders.transitionStale'), variant: 'error' };
    }
  }
  let notice: { text: string; variant: 'error' | 'info' | 'success' | 'warning' } | null = null;
  if (detailSync === 'unverified') {
    // The read that should have answered failed: say what is unknown, never "latest state".
    notice = {
      text: t(
        selectedPending?.kind === 'unknown'
          ? 'orders.recovery.checking'
          : selectedPending
            ? 'orders.transitionStaleUnverified'
            : 'orders.detailReconcileUnverified',
      ),
      variant: 'error',
    };
  } else if (selectedFeedback) {
    notice = feedbackNotice(selectedFeedback);
  }

  const detailProps: OrderDetailDialogProps = {
    order: orderDetail ? withBranchLabel(orderDetail) : null,
    detailError,
    onRetryRead: () => {
      if (selectedOrderId) void openOrder(selectedOrderId);
    },
    restaurantLogoUrl,
    availableTransitions: orderDetail
      ? getAvailableTransitions(orderDetail.status, permissions, orderDetail.type)
      : [],
    isTransitioning: selectedBusy || !!selectedPending || detailSync !== 'current',
    transitionError: notice?.text ?? null,
    transitionNoticeVariant: notice?.variant,
    sync: effectiveSync,
    onReloadDetail: () => {
      if (orderDetail) void reconcileSelectedOrder(orderDetail.id);
    },
    onTransition: (to) => void handleTransition(to),
    onClose: closeSelected,
  };

  // ---- Phase 4.3 One-task Focus (Handoff mode, below the split width) ----
  const focusMode = handoff && !isSplit;
  const sequenceIds = useMemo(
    () => (handoffQueue === null ? [] : handoffSequenceIds(handoffQueue)),
    [handoffQueue],
  );
  const neighbours = focusMode && selectedOrderId !== null ? focusNeighbours(focusSequence, selectedOrderId, sequenceIds) : null;
  // Remember the queue as it was while the focused order was in it: where a departed order used to stand.
  useEffect(() => {
    if (neighbours !== null && neighbours.position !== null && neighbours.sequence !== focusSequence) {
      queueMicrotask(() => setFocusSequence(neighbours.sequence));
    }
  });

  useEffect(() => {
    focusNeighboursRef.current =
      neighbours !== null
        ? { orderId: selectedOrderId, previousId: neighbours.previousId, nextId: neighbours.nextId }
        : { orderId: null, previousId: null, nextId: null };
  });

  function replaceHandoffUrlOrder(orderId: string) {
    const scope = branchRef.current === ALL_BRANCHES ? null : branchRef.current;
    const next = handoffSearch(window.location.search, { handoff: true, orderId, branchId: scope });
    if (next !== window.location.search) window.history.replaceState(null, '', next);
  }
  /**
   * Previous / Next, bound to the order and selection generation displayed when the screen was drawn. A handler
   * kept from an older selection is refused even if that same order is selected again later. The target is resolved
   * at tap time from the CURRENT neighbours.
   * The URL entry is REPLACED, not pushed: Back from a focused order goes to the queue, not through every order
   * that was stepped past. A step during the pause after another step is dropped, so a double tap is one step
   * and never skips an order.
   */
  function stepFocus(fromOrderId: string, generation: number, direction: 'previous' | 'next') {
    if (!focusModeRef.current || selectedIdRef.current !== fromOrderId || selectionGenerationRef.current !== generation) return;
    const current = focusNeighboursRef.current;
    if (current.orderId !== fromOrderId) return;
    const targetId = direction === 'next' ? current.nextId : current.previousId;
    if (targetId === null) return;
    if (actionHold(focusGuardRef.current, targetId, Date.now()) === 'settling') return;
    void openOrder(targetId);
    replaceHandoffUrlOrder(targetId);
  }
  /**
   * "Continue", bound to the exact notice that was displayed (its order and generation). A Continue kept from an
   * older notice finds a different guard and does nothing: it neither releases the newer hold nor clears the
   * newer notice.
   */
  function continueFocus(expected: { orderId: string; generation: number }) {
    const guard = focusGuardRef.current;
    const released = acknowledgeGuard(guard, expected);
    if (released === guard) return;
    commitFocusGuard(released);
    setFocusNotice((current) =>
      current !== null && current.orderId === expected.orderId && current.generation === expected.generation ? null : current,
    );
  }

  const guardHeld =
    focusMode &&
    selectedOrderId !== null &&
    (focusGuard.kind === 'settling' || (focusGuard.kind === 'confirm' && focusGuard.orderId === selectedOrderId));
  const confirming =
    focusNotice !== null &&
    focusGuard.kind === 'confirm' &&
    focusGuard.orderId === focusNotice.orderId &&
    focusGuard.generation === focusNotice.generation;
  const focusNoticeView =
    focusMode && focusNotice !== null && focusNotice.orderId === selectedOrderId
      ? {
          text: t(
            !isHandoffStatus(focusNotice.to)
              ? 'orders.focus.changedDone'
              : confirming
                ? 'orders.focus.changedAction'
                : 'orders.focus.changed',
            { status: statusLabel(focusNotice.to, orderDetail?.type) },
          ),
          showContinue: confirming,
        }
      : null;
  const focusedStatus = selectedOrderId !== null ? orders?.find((order) => order.id === selectedOrderId)?.status : undefined;
  const focusProps: OrderDetailDialogProps | null =
    focusMode && neighbours !== null && selectedOrderId !== null
      ? {
          ...detailProps,
          isTransitioning: detailProps.isTransitioning || guardHeld,
          // The tap carries the order and status its button was drawn for (see handleTransition).
          onTransition: (to) =>
            void handleTransition(to, orderDetail ? { orderId: orderDetail.id, status: orderDetail.status } : undefined),
          largePrimaryAction: true,
          focus: {
            closeLabel: t('orders.focus.back'),
            bar: (
              <HandoffFocusBar
                position={neighbours.position}
                total={neighbours.total}
                groupLabel={
                  neighbours.position !== null && focusedStatus !== undefined && isHandoffStatus(focusedStatus)
                    ? t(`orders.handoff.group.${focusedStatus}` as const)
                    : null
                }
                hasPrevious={neighbours.previousId !== null}
                hasNext={neighbours.nextId !== null}
                navPaused={focusGuard.kind === 'settling'}
                notice={focusNoticeView}
                onBack={closeSelected}
                onPrevious={() => stepFocus(selectedOrderId, selectionGeneration, 'previous')}
                onNext={() => stepFocus(selectedOrderId, selectionGeneration, 'next')}
                onContinue={() => {
                  if (focusNotice !== null) continueFocus({ orderId: focusNotice.orderId, generation: focusNotice.generation });
                }}
              />
            ),
          },
        }
      : null;

  const viewTabs = (
    <ChipGroup
      variant="segmented"
      size={isSplit ? 'md' : 'lg'}
      ariaLabel={t('orders.viewsLabel')}
      options={viewChipOptions}
      value={handoff ? 'handoff' : view}
      onChange={changeTab}
    />
  );

  return (
    // Desktop Split Mode is compact: the view tabs join the header row, gaps
    // tighten and the filter panel slims down, so the queue and the detail
    // pane (with its action bar) start well above the fold. Outside split
    // mode the layout is unchanged. (No bottom clearance for a floating
    // button: the shell does not render one on Orders -- see GuestMenuFab.)
    <div
      ref={workspaceRef}
      className={`flex min-w-0 flex-col ${isSplit ? 'gap-3' : 'gap-5'}`}
    >
      <PageHeader
        title={
          <span ref={pageTitleRef} tabIndex={-1} className="outline-none">
            {t('orders.title')}
          </span>
        }
        description={t('orders.subtitle')}
        actions={
          <>
            {/*
              Data freshness: the time of the last successful read, or -- after a failed
              refresh -- that what is shown may be out of date. Not a live region (it
              changes on every poll). Hidden before the first load fails: the error
              alert already says so.
            */}
            {loadedAt === null && ordersError ? null : (
              <span
                data-testid="orders-freshness"
                data-stale={ordersError ? 'true' : undefined}
                className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${
                  ordersError ? 'bg-warning-soft text-warning' : 'bg-success-soft text-success'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${ordersError ? 'bg-warning' : 'bg-success'}`}
                />
                {loadedAt === null
                  ? t('orders.connecting')
                  : ordersError
                    ? t('orders.notUpToDate', { time: formatTime(loadedAt) })
                    : t('orders.updatedAt', { time: formatTime(loadedAt) })}
              </span>
            )}
            {/* The poll status comes first so it never shifts the tabs or Refresh when it appears. */}
            {isRefreshing && orders !== null ? (
              <span role="status" className="text-xs text-muted-foreground">
                {t('orders.updating')}
              </span>
            ) : null}
            {isSplit ? viewTabs : null}
            <Button variant="secondary" disabled={isRefreshing} onClick={() => void requestListRead('manual')}>
              {t('common.refresh')}
            </Button>
            {/*
              The guest-menu entry lives in the header on Orders (the shell's
              floating button is not rendered here -- it covered Order totals
              and actions). After Refresh, so its end-aligned dropdown stays
              on screen at 320px; icon-only on phones so the header does not
              grow a row and push the queue down.
            */}
            <OpenGuestMenuButton variant="secondary" hideWhenUnavailable compactOnPhone />
          </>
        }
      />

      {isSplit ? null : viewTabs}

      {handoff ? null : (
        <OrdersFilterBar
          compact={isSplit}
          type={typeFilter}
          status={statusFilter}
          statusOptions={statusesForView(view)}
          typeCounts={typeCounts}
          statusCounts={statusCounts}
          search={search}
          sort={appliedSort}
          defaultSort={effectiveSort(view, null)}
          sortOptions={sortsForView(view)}
          branchId={branchFilter}
          branches={branches}
          hasActiveFilters={hasActiveFilters}
          onTypeChange={setTypeFilter}
          onStatusChange={setStatusFilter}
          onSearchChange={setSearch}
          onSortChange={setSort}
          onBranchChange={selectBranch}
          onClear={clearFilters}
          onSortReset={() => setSort(null)}
        />
      )}

      {ordersError ? (
        // Initial failure (nothing loaded) vs. a failed refresh: the
        // previously loaded Orders stay visible and are labelled as possibly
        // out of date rather than presented as live.
        <ReadErrorAlert
          title={
            orders === null
              ? t('orders.loadFailed')
              : loadedAt
                ? t('orders.refreshFailedAt', { time: formatTime(loadedAt) })
                : t('orders.refreshFailed')
          }
          detail={ordersError}
          isRetrying={isRefreshing}
          onRetry={() => void requestListRead('manual')}
        />
      ) : null}

      {isSplit ? (
        <div className="grid grid-cols-[minmax(340px,2fr)_minmax(480px,3fr)] items-start gap-6">
          <div className="flex min-w-0 flex-col gap-4">{queueContent}</div>
          <OrderDetailPane selectedOrderId={selectedOrderId} {...detailProps} />
        </div>
      ) : (
        queueContent
      )}

      {!isSplit && selectedOrderId ? <OrderDetailDialog {...(focusProps ?? detailProps)} /> : null}
    </div>
  );
}

function EmptyState({
  view,
  typeFilter,
  hasActiveFilters,
  hasAnyOrders,
  onClear,
}: {
  view: OrdersView;
  typeFilter: OrderType | null;
  hasActiveFilters: boolean;
  hasAnyOrders: boolean;
  onClear: () => void;
}) {
  const { t } = useStaffI18n();
  let title: string;
  let hint: string;

  if (hasActiveFilters) {
    title = typeFilter
      ? t('orders.empty.filteredType', { type: orderTypeLabel(t, typeFilter) })
      : t('orders.empty.filtered');
    hint = t('orders.empty.filteredHint');
  } else if (view === 'active') {
    title = t('orders.empty.active');
    hint = hasAnyOrders ? t('orders.empty.activeHintDone') : t('orders.empty.activeHint');
  } else if (view === 'completed') {
    title = t('orders.empty.completed');
    hint = t('orders.empty.completedHint');
  } else {
    title = t('orders.empty.all');
    hint = t('orders.empty.allHint');
  }

  return (
    <Card className="flex flex-col items-center gap-2 py-12 text-center">
      <p className="text-sm font-semibold text-foreground">{title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>
      {hasActiveFilters ? (
        <Button variant="secondary" className="mt-2" onClick={onClear}>
          {t('orders.filter.clear')}
        </Button>
      ) : null}
    </Card>
  );
}
