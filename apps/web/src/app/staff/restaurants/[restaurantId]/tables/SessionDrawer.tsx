'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';
import { LoadingState } from '../../../../../components/ui/LoadingState';
import { IconClose } from '../../../../../components/staff/icons';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { ApiError } from '../../../../../lib/api/errors';
import * as sessionsApi from '../../../../../lib/table-sessions/api';
import * as ordersApi from '../../../../../lib/orders/api';
import type { OrderStatus } from '../../../../../lib/orders/types';
import { handoffSearch } from '../../../../../lib/orders/handoff-url';
import { getAvailableTransitions } from '../../../../../lib/orders/transitions';
import {
  ORDERS_ACTION_TIMEOUT_MS,
  classifyOrderActionError,
  type OrderFeedback,
} from '../../../../../lib/orders/handoff-recovery';
import type { SessionOrderRecovery } from '../../../../../lib/table-sessions/order-recovery';
import { RoundActions } from './RoundActions';
import type { SessionCapabilities } from '../../../../../lib/table-sessions/capabilities';
import type { SessionDetail, SessionRound } from '../../../../../lib/table-sessions/types';
import { minutesBetween, useNow } from '../../../../../lib/table-sessions/use-now';
import { StatusBadge } from '../orders/StatusBadge';
import { BillPrintDialog } from './BillPrintDialog';
import { LifecycleBadge, Money, useDurationLabel } from './SessionBadges';
import { CloseSessionDialog } from './SessionActionDialogs';
import { trapDialogTab } from './trapDialogTab';

export type SessionDrawerIntent = 'close' | 'summary';

type OpenDialog = { kind: 'close' } | { kind: 'summary' } | null;

/** Poll the open session while the tab is visible; a background tick never queues behind anything. */
const SESSION_POLL_INTERVAL_MS = 15_000;
/** Every detail read is bounded: a hung read would otherwise hold the single in-flight slot and stop every later poll. */
const SESSION_READ_TIMEOUT_MS = 10_000;
/** A background read shows the "refreshing" state (and disables actions) only if it is slow, so a normal poll never flickers. */
const SLOW_BACKGROUND_READ_MS = 1_000;

/** `initial` and `reconcile` (Retry, after a write) are never dropped; `poll` and `visible` are skippable background reads. */
type ReadReason = 'initial' | 'reconcile' | 'poll' | 'visible';
type ReadPromise = Promise<SessionDetail | null>;

/**
 * Table Session detail panel (design v3, V1 scope correction). A bespoke
 * right-hand panel (full screen on a phone), like the Order detail: identity,
 * lifecycle badge, the Backend-computed order totals, the rounds with each
 * order's own kitchen status and the audit history. The platform manages no
 * payments, so nothing here records, shows or implies one. Every amount shown
 * is exactly what the Backend returned; staff actions go through the Backend
 * and the panel simply re-renders the answer.
 *
 * `intent` lets a board card jump straight to the close dialog or the order
 * summary; both still run on this panel, so there is one implementation.
 */
export function SessionDrawer({
  restaurantId,
  sessionId,
  caps,
  boardBranchId,
  boardFresh,
  isBoardFresh,
  onMutationStart,
  onMutationEnd,
  orderRecovery,
  permissions,
  canViewOrders,
  intent,
  presentation = 'modal',
  onClose,
  onDetailLoaded,
}: {
  restaurantId: string;
  sessionId: string;
  caps: SessionCapabilities;
  boardBranchId: string | null;
  boardFresh: boolean;
  isBoardFresh: () => boolean;
  onMutationStart: () => boolean;
  onMutationEnd: (drawerIsCurrent: boolean) => void;
  /**
   * Unsettled order transitions (unknown outcome / conflict). Owned by the Tables workspace, NOT by this
   * drawer, so a pending recovery survives switching sessions and closing and reopening the panel.
   */
  orderRecovery: SessionOrderRecovery;
  /** The Membership's permission keys: only the order actions they allow are offered (the Backend enforces). */
  permissions: string[];
  canViewOrders: boolean;
  intent?: SessionDrawerIntent;
  /** Split fills a bounded workspace container; modal overlays the viewport. */
  presentation?: 'modal' | 'split';
  onClose: () => void;
  onDetailLoaded?: (detail: SessionDetail) => void;
}) {
  const { t, tp, formatDateTime, formatTime } = useStaffI18n();
  const durationLabel = useDurationLabel();
  const now = useNow();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog>(
    intent === 'summary' ? { kind: 'summary' } : null,
  );
  // Mirrors `dialog` synchronously so a poll tick never races the render that opens a dialog.
  const dialogRef = useRef<OpenDialog>(dialog);
  const showDialog = useCallback((next: OpenDialog) => {
    dialogRef.current = next;
    setDialog(next);
  }, []);
  const [lastReadAt, setLastReadAt] = useState<Date | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Order control: one action at a time, with its error shown on the order it concerns.
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<{ orderId: string; message: string } | null>(null);
  const recovery = useSyncExternalStore(orderRecovery.subscribe, orderRecovery.getSnapshot, orderRecovery.getSnapshot);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const setPanelRef = useCallback((panel: HTMLDivElement | null) => {
    panelRef.current = panel;
    if (panel && !openerRef.current && document.activeElement instanceof HTMLElement) {
      openerRef.current = document.activeElement;
    }
  }, []);
  const intentHandledRef = useRef(false);
  const mountedRef = useRef(false);
  const generationRef = useRef(0);
  const requestRef = useRef(0);
  const freshRef = useRef(false);
  const detailRef = useRef<SessionDetail | null>(null);
  const mutationRef = useRef(false);
  /** The one detail read in flight, and at most one fresh read queued behind it (mirrors KitchenBoard). */
  const inFlightRef = useRef<{ seq: number; promise: ReadPromise } | null>(null);
  const queuedRef = useRef<ReadPromise | null>(null);
  const onDetailLoadedRef = useRef(onDetailLoaded);
  useEffect(() => {
    onDetailLoadedRef.current = onDetailLoaded;
  }, [onDetailLoaded]);
  const [readState, setReadState] = useState<'loading' | 'refreshing' | 'fresh' | 'stale' | 'failed'>('loading');

  const runRead = useCallback(
    (background: boolean): ReadPromise => {
      const request = ++requestRef.current;
      // Numbered when it STARTS: only a read that started after a failed write may answer for that write.
      const orderRead = orderRecovery.startRead();
      // Any read, background included, withdraws the "known fresh" claim: a click spanning a read is refused.
      freshRef.current = false;
      let slowTimer: number | null = null;
      if (background) {
        // Quiet by default (no alert, no disabled flicker, focus untouched); loud only when it drags on.
        slowTimer = window.setTimeout(() => {
          if (mountedRef.current && request === requestRef.current) {
            setReadState((state) => (state === 'fresh' ? 'refreshing' : state));
          }
        }, SLOW_BACKGROUND_READ_MS);
      } else {
        setReadState(detailRef.current ? 'refreshing' : 'loading');
      }
      const promise = (async (): ReadPromise => {
        try {
          const fresh = await sessionsApi.getSession(restaurantId, sessionId, {
            signal: AbortSignal.timeout(SESSION_READ_TIMEOUT_MS),
          });
          // A write that started, or a remount, after this read began makes its answer untrustworthy.
          if (!mountedRef.current || request !== requestRef.current) return null;
          detailRef.current = fresh;
          freshRef.current = true;
          setDetail(fresh);
          setLastReadAt(new Date());
          setReadState('fresh');
          setLoadError(null);
          orderRecovery.applyRead(
            sessionId,
            orderRead,
            new Map(fresh.rounds.map((item) => [item.order.id, item.order.status])),
          );
          onDetailLoadedRef.current?.(fresh);
          return fresh;
        } catch (error) {
          if (!mountedRef.current || request !== requestRef.current) return null;
          if (isUnauthenticatedError(error)) {
            redirectToLogin();
            return null;
          }
          // The last detail stays on screen, labelled out of date, with actions off until a read succeeds.
          setLoadError(describeError(error));
          setReadState(detailRef.current ? 'stale' : 'failed');
          return null;
        } finally {
          if (slowTimer !== null) window.clearTimeout(slowTimer);
          if (inFlightRef.current?.seq === request) inFlightRef.current = null;
        }
      })();
      inFlightRef.current = { seq: request, promise };
      return promise;
    },
    [restaurantId, sessionId, orderRecovery],
  );

  /**
   * The single entry point for detail reads: at most one in flight. A background
   * tick (poll / tab visible) is skipped while a read is in flight, a write is
   * running or a dialog is open -- never queued. A reconcile read (Retry, after
   * a write) is never dropped: it queues exactly one fresh read behind the
   * in-flight one.
   */
  const requestRead = useCallback(
    (reason: ReadReason): ReadPromise => {
      if (!mountedRef.current) return Promise.resolve(null);
      const background = reason === 'poll' || reason === 'visible';
      if (background && (mutationRef.current || dialogRef.current !== null)) return Promise.resolve(null);
      if (queuedRef.current) return queuedRef.current;
      const inFlight = inFlightRef.current;
      if (!inFlight) return runRead(background);
      if (reason !== 'reconcile') return inFlight.promise;
      const generation = generationRef.current;
      const queued: ReadPromise = inFlight.promise.then(() => {
        if (queuedRef.current === queued) queuedRef.current = null;
        if (!mountedRef.current || generationRef.current !== generation) return null;
        return runRead(false);
      });
      queuedRef.current = queued;
      return queued;
    },
    [runRead],
  );

  const load = useCallback(() => requestRead('reconcile'), [requestRead]);

  useEffect(() => {
    mountedRef.current = true;
    generationRef.current += 1;
    queueMicrotask(() => {
      if (mountedRef.current) void requestRead('initial');
    });
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      freshRef.current = false;
      requestRef.current += 1;
      inFlightRef.current = null;
      queuedRef.current = null;
      // A notice about a settled order has served its purpose; an unresolved one stays for the next time this session opens.
      orderRecovery.dismissSettled();
    };
  }, [requestRead, orderRecovery]);

  // Keep the open session current: poll while the tab is visible, and read again when it becomes visible.
  useEffect(() => {
    const tick = (reason: 'poll' | 'visible') => {
      if (document.visibilityState === 'visible') void requestRead(reason);
    };
    const timer = window.setInterval(() => tick('poll'), SESSION_POLL_INTERVAL_MS);
    const onVisibility = () => tick('visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [requestRead]);

  // A "Close session" entered from a board card opens the close dialog once the
  // session has loaded -- and only when it is still OPEN and closable.
  useEffect(() => {
    if (intent !== 'close' || intentHandledRef.current || !detail || detail.branch.id !== boardBranchId || readState !== 'fresh' || !boardFresh) return;
    intentHandledRef.current = true;
    if (detail.status === 'OPEN' && caps.canClose) {
      queueMicrotask(() => showDialog({ kind: 'close' }));
    }
  }, [intent, detail, caps.canClose, boardBranchId, boardFresh, readState, showDialog]);

  // Escape closes the panel -- but never while a nested dialog (which handles its own
  // Escape) is open. The latest handler is kept in a ref so re-renders never re-bind it.
  const onCloseRef = useRef(onClose);
  const nestedOpenRef = useRef(dialog !== null);
  const presentationRef = useRef(presentation);
  useEffect(() => {
    onCloseRef.current = onClose;
    nestedOpenRef.current = dialog !== null;
    presentationRef.current = presentation;
  });
  useEffect(() => {
    // Remember the opener until the detail itself unmounts, not on breakpoint changes.
    const opener = openerRef.current;
    if (!nestedOpenRef.current) closeRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (nestedOpenRef.current || !panelRef.current) return;
      if (event.key === 'Escape' && (presentationRef.current === 'modal' || panelRef.current.contains(document.activeElement))) {
        event.preventDefault();
        onCloseRef.current();
      } else if (presentationRef.current === 'modal') {
        trapDialogTab(event, panelRef.current);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (opener && opener.isConnected && opener !== document.body) opener.focus();
    };
  }, []);

  const hadDialogRef = useRef(dialog !== null);
  useEffect(() => {
    const dialogJustClosed = hadDialogRef.current && dialog === null;
    hadDialogRef.current = dialog !== null;
    if ((presentation === 'modal' || dialogJustClosed) && dialog === null && !panelRef.current?.contains(document.activeElement)) {
      closeRef.current?.focus();
    }
  }, [presentation, dialog]);

  function closeDialog() {
    if (isSubmitting) return;
    showDialog(null);
    setActionError(null);
  }

  /** Runs one staff action; on success re-renders the Backend's answer, on failure shows the stable error. */
  async function run(
    action: () => Promise<SessionDetail>,
    successNotice: string,
    refreshOnCodes: string[] = [],
  ) {
    if (!boardBranchId || detailRef.current?.branch.id !== boardBranchId || !boardFresh || !isBoardFresh() || !freshRef.current || mutationRef.current || !onMutationStart()) return;
    mutationRef.current = true;
    requestRef.current += 1; // any read already running predates this write and must not land
    const generation = generationRef.current;
    const isCurrent = () => mountedRef.current && generationRef.current === generation;
    freshRef.current = false;
    setIsSubmitting(true);
    setActionError(null);
    try {
      const updated = await action();
      if (!isCurrent()) return;
      detailRef.current = updated;
      freshRef.current = true;
      setDetail(updated);
      setLastReadAt(new Date());
      setReadState('fresh');
      showDialog(null);
      setNotice(successNotice);
    } catch (error) {
      if (!isCurrent()) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      const unknown = !(error instanceof ApiError) || error.status === 408 || error.status >= 500;
      if (unknown || (error instanceof ApiError && (error.status === 409 || refreshOnCodes.includes(error.code)))) {
        showDialog(null);
        setNotice(unknown ? t('sessions.detail.unknownOutcome') : describeError(error));
        await load();
      } else {
        freshRef.current = true;
        setActionError(describeError(error));
      }
    } finally {
      onMutationEnd(isCurrent());
      if (isCurrent()) {
        mutationRef.current = false;
        setIsSubmitting(false);
      }
    }
  }

  /**
   * The same action, with the same safeguards, as the Orders page: PATCH the order
   * status with the status we saw (`expectedStatus`), at most once and bounded by a
   * client timeout, then re-read the session. The write is never replayed.
   * A conflict (`ORDER_STATUS_CHANGED`, `ORDER_INVALID_TRANSITION`, a vanished
   * order) or NO answer (timeout, network failure, 408, 5xx) is recorded in the
   * workspace-owned `orderRecovery`: that order stays blocked until a read that
   * STARTED afterwards reports its real state. For an unknown outcome an unchanged
   * status is not proof the write failed -- the server may still commit it -- so
   * only the settle window (a heuristic, never proof) ever releases it, and even
   * then as "unconfirmed". Recording happens even if the Staff member has already
   * switched sessions or closed the panel; the store outlives this drawer.
   */
  async function handleOrderTransition(round: SessionRound, to: OrderStatus) {
    if (!canViewOrders || !boardBranchId || detailRef.current?.branch.id !== boardBranchId || !boardFresh || !isBoardFresh() || !freshRef.current || mutationRef.current) return;
    const orderId = round.order.id;
    if (orderRecovery.getSnapshot().checks[orderId]) return;
    const current = detailRef.current?.rounds.find((item) => item.order.id === orderId);
    if (!current || current.order.status !== round.order.status ||
        !getAvailableTransitions(current.order.status, permissions, current.order.type).some((item) => item.to === to)) return;
    if (!onMutationStart()) return;
    mutationRef.current = true;
    requestRef.current += 1; // any read already running predates this write and must not land
    const generation = generationRef.current;
    const isCurrent = () => mountedRef.current && generationRef.current === generation;
    freshRef.current = false;
    const sessionIdAtStart = sessionId;
    setBusyOrderId(orderId);
    setOrderError(null);
    try {
      await ordersApi.updateOrderStatus(
        restaurantId,
        orderId,
        { expectedStatus: round.order.status, status: to },
        { signal: AbortSignal.timeout(ORDERS_ACTION_TIMEOUT_MS) },
      );
      if (!isCurrent()) return;
      await load();
    } catch (error) {
      const failure = classifyOrderActionError(error);
      if (failure === 'unauthenticated') {
        if (isCurrent()) redirectToLogin();
        return;
      }
      if (failure === 'conflict' || failure === 'unknown') {
        // Never retry a write whose outcome is unknown or stale; the order stays blocked until a later read answers.
        orderRecovery.record({
          orderId,
          sessionId: sessionIdAtStart,
          branchId: boardBranchId,
          from: round.order.status,
          to,
          kind: failure,
        });
      }
      if (!isCurrent()) return;
      if (failure === 'denied' || failure === 'rejected') {
        // Definitely not applied; the order stays actionable once the re-read confirms the state.
        setOrderError({ orderId, message: describeError(error) });
      }
      await load();
    } finally {
      onMutationEnd(isCurrent());
      if (isCurrent()) {
        mutationRef.current = false;
        setBusyOrderId(null);
      }
    }
  }

  function handleClose(policy: 'KEEP' | 'REJECT' | undefined) {
    const current = detailRef.current;
    if (!boardBranchId || current?.branch.id !== boardBranchId || !boardFresh || !isBoardFresh() || !freshRef.current || mutationRef.current || !caps.canClose || current.status !== 'OPEN' ||
        (current.pendingOrderCount > 0 && !policy) || (policy === 'REJECT' && !caps.canRejectOrders)) return;
    void run(
      () => sessionsApi.closeSession(restaurantId, sessionId, policy ? { pendingOrders: policy } : {}),
      t('sessions.notice.closed'),
      ['SESSION_HAS_PENDING_ORDERS'],
    );
  }

  /** The status as Staff see it: a delivered order reads "Delivered", not "Served" (as on the Orders page). */
  function recoveryNotice(round: SessionRound): { text: string; variant: 'info' | 'success' | 'warning' } | null {
    const item: OrderFeedback | undefined = recovery.feedback[round.order.id];
    if (!item) return null;
    const status = t(
      round.order.type === 'DELIVERY' && item.status === 'SERVED'
        ? 'orders.status.DELIVERED'
        : (`orders.status.${item.status}` as const),
    );
    switch (item.kind) {
      case 'conflict':
        return { text: t('orders.recovery.conflict'), variant: 'warning' };
      case 'conflictResolved':
        return { text: t('orders.transitionStale'), variant: 'warning' };
      case 'checking':
        // The drawer's long-standing wording for "the write may or may not have happened".
        return { text: t('sessions.detail.unknownOutcome'), variant: 'warning' };
      case 'stillSame':
        return {
          text:
            item.observedAt === undefined
              ? t('sessions.detail.unknownOutcome')
              : t('orders.recovery.stillSame', { status, time: formatTime(new Date(item.observedAt)) }),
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
      default:
        return null;
    }
  }

  const branchMatchesBoard = !!boardBranchId && detail?.branch.id === boardBranchId;
  const showAwaiting =
    detail !== null &&
    (detail.pendingOrderCount > 0 || detail.totals.pendingTotal !== '0.00');
  const endMs = detail?.closedAt ? new Date(detail.closedAt).getTime() : now;
  const minutes = detail ? minutesBetween(detail.openedAt, endMs) : 0;

  return (
    <>
      <div className={presentation === 'modal' ? 'fixed inset-0 z-[45] print:hidden' : 'h-full min-h-0 w-full print:hidden'}>
        {presentation === 'modal' ? <div className="absolute inset-0 bg-foreground/40" onClick={onClose} aria-hidden="true" /> : null}
        <div
          ref={setPanelRef}
          role={presentation === 'modal' ? 'dialog' : 'region'}
          aria-modal={presentation === 'modal' ? true : undefined}
          aria-labelledby="session-drawer-title"
          tabIndex={-1}
          className={presentation === 'modal'
            ? 'absolute inset-y-0 end-0 flex w-full flex-col bg-card shadow-xl sm:max-w-[600px] sm:border-s sm:border-border'
            : 'flex h-full min-h-0 w-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm'}
        >
          <div className="flex flex-shrink-0 items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              {detail ? (
                <div className="flex flex-wrap items-center gap-2">
                  <LifecycleBadge status={detail.status} />
                </div>
              ) : null}
              <h2
                id="session-drawer-title"
                dir="auto"
                className="mt-2 truncate text-start text-xl font-semibold text-foreground"
              >
                {detail
                  ? t('sessions.detail.title', { number: detail.table.tableNumber })
                  : t('sessions.detail.loading')}
              </h2>
              {detail ? (
                <p className="mt-0.5 text-sm text-muted-foreground">
                  <bdi dir="auto">{detail.branch.name}</bdi>
                </p>
              ) : null}
              {detail && lastReadAt ? (
                // Plain text, not a live region: a poll must never be announced.
                <p data-testid="session-drawer-updated" dir="auto" className="mt-0.5 text-xs text-muted-foreground">
                  {t(loadError ? 'sessions.detail.notUpToDate' : 'sessions.detail.updatedAt', { time: formatTime(lastReadAt) })}
                </p>
              ) : null}
            </div>
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={t('sessions.action.closeDrawer')}
              className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconClose className="h-5 w-5" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            {notice ? (
              <div className="mb-4">
                <Alert variant={notice === t('sessions.notice.closed') ? 'success' : 'warning'}>{notice}</Alert>
              </div>
            ) : null}
            {detail && !branchMatchesBoard ? <Alert variant="warning">{t('sessions.detail.wrongBranch')}</Alert> : null}
            {readState === 'refreshing' ? <Alert variant="info">{t('sessions.detail.refreshing')}</Alert> : null}
            {loadError ? (
              <Alert variant="error">
                <div className="flex items-center justify-between gap-4">
                  <span>{readState === 'stale' ? t('sessions.detail.stale') : loadError}</span>
                  <Button variant="secondary" size="sm" onClick={() => void load()}>
                    {t('common.retry')}
                  </Button>
                </div>
              </Alert>
            ) : null}
            {!detail && !loadError ? <LoadingState label={t('sessions.detail.loading')} /> : null}

            {detail ? (
              <div className="flex flex-col gap-6">
                {/* order totals (all amounts from the Backend): accepted = counted, awaiting = not counted */}
                <section aria-labelledby="session-total-title" className="flex flex-col gap-2">
                  <h3 id="session-total-title" className="sr-only">
                    {t('sessions.summary.title')}
                  </h3>
                  <div
                    className={`grid gap-3 ${showAwaiting ? 'sm:grid-cols-2' : 'grid-cols-1'}`}
                  >
                    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                      <p className="text-xs font-medium text-muted-foreground">
                        {t('sessions.summary.accepted')}
                      </p>
                      <p className="mt-1 text-2xl font-bold leading-tight text-foreground">
                        <Money amount={detail.totals.acceptedTotal} currency={detail.currencyCode} />
                      </p>
                    </div>
                    {showAwaiting ? (
                      <div className="rounded-xl border border-dashed border-warning/50 bg-warning-soft/60 p-4">
                        <p className="text-xs font-medium text-warning">{t('sessions.summary.awaiting')}</p>
                        <p className="mt-1 text-2xl font-bold leading-tight text-foreground">
                          <Money amount={detail.totals.pendingTotal} currency={detail.currencyCode} />
                        </p>
                        {detail.pendingOrderCount > 0 ? (
                          <p className="mt-1 text-xs font-semibold text-warning">
                            {tp('sessions.card.pending', detail.pendingOrderCount)}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{t('sessions.summary.serverNote')}</p>
                </section>

                {/* actions */}
                <div className="flex flex-wrap gap-2">
                  {detail.status === 'OPEN' && caps.canClose ? (
                    <Button
                      variant="danger"
                      disabled={!branchMatchesBoard || readState !== 'fresh' || !boardFresh || isSubmitting || busyOrderId !== null}
                      onClick={() => {
                        if (!boardBranchId || detailRef.current?.branch.id !== boardBranchId || !freshRef.current || !boardFresh || !isBoardFresh() || mutationRef.current) return;
                        setActionError(null);
                        showDialog({ kind: 'close' });
                      }}
                    >
                      {t('sessions.action.close')}
                    </Button>
                  ) : null}
                  {caps.canView ? (
                    <Button variant="secondary" onClick={() => showDialog({ kind: 'summary' })}>
                      {t('sessions.action.summary')}
                    </Button>
                  ) : null}
                </div>

                {/* rounds */}
                <section aria-labelledby="session-rounds-title" className="flex flex-col gap-3">
                  <h3 id="session-rounds-title" className="text-sm font-semibold text-foreground">
                    {t('sessions.detail.rounds')}
                  </h3>
                  {detail.rounds.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('sessions.detail.noOrders')}</p>
                  ) : null}
                  {detail.rounds.map((round) => (
                    <article
                      key={round.order.id}
                      data-ready-order={round.order.status === 'READY' ? 'true' : undefined}
                      className={`rounded-lg border p-3 ${
                        round.order.status === 'PENDING'
                          ? 'border-dashed border-warning/50 bg-warning-soft/40'
                          : round.order.status === 'READY'
                            ? 'border-success/50 bg-success-soft/40'
                            : 'border-border'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {t('sessions.detail.round', { number: round.roundNumber })}
                          </span>
                          <StatusBadge status={round.order.status} type={round.order.type} />
                        </div>
                        <span className="text-xs text-muted-foreground">
                          <bdi dir="ltr">{formatDateTime(round.order.createdAt)}</bdi>
                        </span>
                      </div>
                      {round.order.status === 'PENDING' ? (
                        <p className="mt-1 text-xs font-medium text-warning">{t('sessions.detail.notCounted')}</p>
                      ) : null}
                      <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                        {round.order.items.map((item, index) => (
                          <li key={`${item.productId}-${index}`}>
                            <div className="flex justify-between gap-3">
                              <span className="min-w-0">
                                <bdi dir="ltr">{item.quantity}×</bdi>{' '}
                                <bdi dir="auto">{item.productNameSnapshot}{item.variantName ? ` · ${item.variantName}` : ''}</bdi>
                              </span>
                              <span className="whitespace-nowrap text-foreground">
                                <Money amount={item.lineTotal} currency={round.order.currencyCode} />
                              </span>
                            </div>
                            {item.modifiers.map((modifier, modifierIndex) => (
                              <p key={modifierIndex} className="ps-4 text-xs text-muted-foreground">
                                + <bdi dir="auto">{modifier.groupName}</bdi>:{' '}
                                <bdi dir="auto">{modifier.optionName}</bdi>
                                {modifier.priceAdjustment !== '0.00' ? (
                                  <>
                                    {' '}
                                    <bdi dir="ltr">+{modifier.priceAdjustment}</bdi>
                                  </>
                                ) : null}
                              </p>
                            ))}
                          </li>
                        ))}
                        {round.order.promotions?.map((promotion, index) => (
                          <li key={`promotion-${index}`} className="flex justify-between gap-3 text-success">
                            <span className="min-w-0 break-words"><bdi dir="auto">{promotion.title ?? t('orders.pricing.promotion')}</bdi></span>
                            <span className="whitespace-nowrap">
                              <Money amount={`−${promotion.amount}`} currency={round.order.currencyCode} />
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 flex justify-between gap-3 border-t border-border pt-2 text-sm font-semibold text-foreground">
                        <span>&nbsp;</span>
                        <Money amount={round.order.totalAmount} currency={round.order.currencyCode} />
                      </p>
                      {round.order.status === 'READY' && canViewOrders && branchMatchesBoard && readState === 'fresh' ? (
                        <Link
                          href={`/staff/restaurants/${encodeURIComponent(restaurantId)}/orders${handoffSearch('', { handoff: true, branchId: detail.branch.id, orderId: round.order.id })}`}
                          className="mt-3 inline-flex min-h-10 items-center text-sm font-semibold text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {t('sessions.detail.viewOrder')}
                        </Link>
                      ) : null}
                      <RoundActions
                        round={round}
                        permissions={canViewOrders ? permissions : []}
                        busy={busyOrderId === round.order.id}
                        disabled={!branchMatchesBoard || busyOrderId !== null || isSubmitting || readState !== 'fresh' || !boardFresh || !!recovery.checks[round.order.id]}
                        error={orderError?.orderId === round.order.id ? orderError.message : null}
                        notice={recoveryNotice(round)}
                        onTransition={(to) => void handleOrderTransition(round, to)}
                      />
                    </article>
                  ))}
                  {detail.excludedOrderCount > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {tp('sessions.detail.excluded', detail.excludedOrderCount)}
                    </p>
                  ) : null}
                </section>

                {/* session facts */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-5 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('sessions.detail.sessionId')}</dt>
                    <dd className="font-medium text-foreground">
                      <bdi dir="ltr">#{detail.id.replace(/^session-/, '').slice(0, 8).toUpperCase()}</bdi>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('sessions.detail.duration')}</dt>
                    <dd className="font-medium text-foreground">
                      <bdi dir="auto">{durationLabel(minutes)}</bdi>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{t('sessions.detail.opened')}</dt>
                    <dd className="font-medium text-foreground">
                      <bdi dir="ltr">{formatDateTime(detail.openedAt)}</bdi>
                    </dd>
                    <dd className="text-xs text-muted-foreground">
                      {t(`sessions.detail.openedVia.${detail.openedVia}` as const)}
                    </dd>
                  </div>
                  {detail.closedAt ? (
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('sessions.detail.closed')}</dt>
                      <dd className="font-medium text-foreground">
                        <bdi dir="ltr">{formatDateTime(detail.closedAt)}</bdi>
                      </dd>
                      {detail.closureReason ? (
                        <dd className="text-xs text-muted-foreground">
                          {t(`sessions.detail.closure.${detail.closureReason}` as const)}
                        </dd>
                      ) : null}
                    </div>
                  ) : null}
                </dl>

                {/* history */}
                <section aria-labelledby="session-history-title" className="flex flex-col gap-2">
                  <h3 id="session-history-title" className="text-sm font-semibold text-foreground">
                    {t('sessions.history.title')}
                  </h3>
                  <ul className="flex flex-col gap-1.5 text-sm">
                    {detail.events.map((event, index) => (
                      <li key={index} className="flex flex-wrap justify-between gap-2">
                        <span>
                          {t(`sessions.history.${event.type}` as const)}
                          <span className="text-xs text-muted-foreground">
                            {' · '}
                            {t(`sessions.history.actor.${event.actorType}` as const)}
                          </span>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          <bdi dir="ltr">{formatDateTime(event.occurredAt)}</bdi>
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {detail && dialog?.kind === 'close' ? (
        <CloseSessionDialog
          pendingCount={detail.pendingOrderCount}
          canRejectOrders={caps.canRejectOrders}
          isSubmitting={isSubmitting}
          disabled={!branchMatchesBoard || readState !== 'fresh' || !boardFresh || busyOrderId !== null}
          error={actionError}
          onConfirm={handleClose}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.kind === 'summary' ? (
        <BillPrintDialog
          restaurantId={restaurantId}
          sessionId={sessionId}
          onClose={() => showDialog(null)}
        />
      ) : null}
    </>
  );
}
