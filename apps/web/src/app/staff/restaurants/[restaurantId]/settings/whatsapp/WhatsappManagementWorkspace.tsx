'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import type { MessageKey } from '../../../../../../lib/i18n/messages';
import * as branchesApi from '../../../../../../lib/branches/api';
import type { BranchItem } from '../../../../../../lib/branches/types';
import { localizedName } from '../../../../../../lib/i18n/localized-name';
import { ApiError } from '../../../../../../lib/api/errors';
import { isUnauthenticatedError, redirectToLogin } from '../../../../../../lib/menu/error-message';
import {
  getDashboardConnection,
  invalidateDashboardConnection,
  subscribeDashboardConnection,
  subscribeDashboardConnectionFailures,
  subscribeDashboardConnectionResults,
} from '../../../../../../lib/whatsapp-tracking/d1-get-connection';
import {
  branchListDisagrees,
  connectionPollDue,
  deriveBranchRows,
  derivePrimaryStatus,
  inheritingCount,
  routingOnlyCount,
  type BranchWhatsappRow,
  type ConnectionRead,
  type PrimaryStatus,
  type TrackingKind,
} from '../../../../../../lib/whatsapp-management/model';
import { Alert } from '../../../../../../components/ui/Alert';
import { Badge, type BadgeProps } from '../../../../../../components/ui/Badge';
import { Button } from '../../../../../../components/ui/Button';
import { LoadingState } from '../../../../../../components/ui/LoadingState';
import { PageHeader } from '../../../../../../components/ui/PageHeader';
import { SectionCard } from '../../../../../../components/ui/SectionCard';
import { SettingsBackLink } from '../../../../../../components/staff/SettingsBackLink';
import { StaffFeedbackToast, type StaffFeedbackVariant } from '../../../../../../components/staff/StaffFeedbackToast';
import { WhatsappConnectionCard } from '../ordering/WhatsappConnectionCard';
import { BranchNumberDialog, type BranchNumberMode } from './BranchNumberDialog';
import { PrimaryNumberDialog } from './PrimaryNumberDialog';

type BadgeVariant = NonNullable<BadgeProps['variant']>;

const PRIMARY_BADGE: Record<PrimaryStatus, { variant: BadgeVariant; label: MessageKey; help: MessageKey | null }> = {
  LOADING: { variant: 'neutral', label: 'waMgmt.status.loading', help: null },
  PAIRING: { variant: 'neutral', label: 'waMgmt.status.pairing', help: 'waMgmt.status.help.pairing' },
  STALE: { variant: 'warning', label: 'waMgmt.status.stale', help: 'waMgmt.status.help.stale' },
  NOT_ENTITLED: { variant: 'neutral', label: 'waMgmt.status.notEntitled', help: 'waMgmt.status.help.notEntitled' },
  NO_NUMBER: { variant: 'warning', label: 'waMgmt.status.noNumber', help: 'waMgmt.status.help.noNumber' },
  ORDERING_OFF: { variant: 'neutral', label: 'waMgmt.status.orderingOff', help: 'waMgmt.status.help.orderingOff' },
  NOT_VISIBLE: { variant: 'neutral', label: 'waMgmt.status.notVisible', help: 'waMgmt.status.help.notVisible' },
  NOT_CONFIGURED: { variant: 'neutral', label: 'waMgmt.status.notConfigured', help: 'waMgmt.status.help.notConfigured' },
  UNAVAILABLE: { variant: 'warning', label: 'waMgmt.status.unavailable', help: 'waMgmt.status.help.unavailable' },
  NOT_LINKED: { variant: 'warning', label: 'waMgmt.status.notLinked', help: 'waMgmt.status.help.notLinked' },
  NUMBER_MISMATCH: { variant: 'warning', label: 'waMgmt.status.numberMismatch', help: 'waMgmt.status.help.numberMismatch' },
  VERIFIED: { variant: 'success', label: 'waMgmt.status.verified', help: 'waMgmt.status.help.verified' },
};

const TRACKING_BADGE: Record<TrackingKind, { variant: BadgeVariant; label: MessageKey }> = {
  VERIFIED: { variant: 'success', label: 'waMgmt.tracking.verified' },
  SAME_NUMBER_NOT_VERIFIED: { variant: 'warning', label: 'waMgmt.tracking.sameNotVerified' },
  ROUTING_ONLY: { variant: 'neutral', label: 'waMgmt.tracking.routingOnly' },
  NO_DESTINATION: { variant: 'warning', label: 'waMgmt.tracking.noDestination' },
  STALE: { variant: 'neutral', label: 'waMgmt.tracking.stale' },
};

export interface WhatsappManagementWorkspaceProps {
  restaurantId: string;
  /** The saved primary number (`/auth/me` contact.whatsapp). */
  initialPrimary: string | null;
  /** The Restaurant's WhatsApp ordering switch (Settings > Ordering). */
  initialOrderingEnabled: boolean;
  /** Platform package: `WHATSAPP_ORDERING`. */
  entitled: boolean;
  /** `branches.view` (UX only; the Backend re-checks). */
  canViewBranches: boolean;
  /** `restaurant.manage` + all branches: change the primary number and pair the device. */
  canManageRestaurant: boolean;
  /** `branches.manage` + all branches (DEC-078): set, change or reset a Branch number. */
  canEditBranchNumbers: boolean;
  /** all branches + restaurant settings: may read the connection status. */
  canReadConnection: boolean;
}

/**
 * The Branch list of THIS Restaurant, as the Backend last answered for this member. `fresh` is false from the moment
 * something that changes it happened (the primary number moved) until a reload succeeds; `reloadFailed` says that reload
 * failed. Items are kept while stale only so the screen can say so; they are never presented as current.
 */
type BranchesState =
  | { status: 'loading' }
  | { status: 'failed' }
  /** The Backend refused the read (permission or scope changed, or not found): no Branch data is kept or shown. */
  | { status: 'denied' }
  | { status: 'ok'; items: BranchItem[]; fresh: boolean; reloadFailed: boolean };

const REQUEST_TIMEOUT_MS = 10_000;
const POLL_CHECK_MS = 10_000;

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}
function isRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

export function WhatsappManagementWorkspace(props: WhatsappManagementWorkspaceProps) {
  const {
    restaurantId,
    entitled,
    canViewBranches,
    canManageRestaurant,
    canEditBranchNumbers,
    canReadConnection,
  } = props;
  const { t, tp, locale } = useStaffI18n();
  const router = useRouter();
  const [primary, setPrimary] = useState<string | null>(props.initialPrimary);
  const [orderingEnabled, setOrderingEnabled] = useState(props.initialOrderingEnabled);
  // The server is the authority for the Membership snapshot: when `router.refresh()` (or any navigation) delivers new
  // values, adopt them instead of keeping an older local copy. React's documented "adjust state while rendering" pattern.
  const [seenProps, setSeenProps] = useState({ primary: props.initialPrimary, ordering: props.initialOrderingEnabled });
  if (seenProps.primary !== props.initialPrimary || seenProps.ordering !== props.initialOrderingEnabled) {
    setSeenProps({ primary: props.initialPrimary, ordering: props.initialOrderingEnabled });
    setPrimary(props.initialPrimary);
    setOrderingEnabled(props.initialOrderingEnabled);
  }
  const [branches, setBranches] = useState<BranchesState>(canViewBranches ? { status: 'loading' } : { status: 'denied' });
  const [readSnapshot, setReadSnapshot] = useState<{ key: string; read: ConnectionRead } | null>(null);
  const [feedback, setFeedback] = useState<{ variant: StaffFeedbackVariant; message: string } | null>(null);
  const [primaryDialog, setPrimaryDialog] = useState(false);
  const [branchDialog, setBranchDialog] = useState<{ branch: BranchItem; mode: BranchNumberMode } | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const rememberOpener = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const restoreFocus = () => window.setTimeout(() => opener.current?.focus(), 0);

  // --- Branches (existing GET /restaurants/:id/branches) -----------------------------------------------------
  // One read at a time per mounted screen: a newer read (or unmount) supersedes an older one, and a superseded answer
  // can never replace what is on screen -- not even if it arrives last. The page is keyed by Restaurant and permissions,
  // so a different Restaurant or a changed Membership starts from an empty state and its own sequence.
  const branchRead = useRef<{ seq: number; controller: AbortController | null }>({ seq: 0, controller: null });
  const loadBranches = useCallback(async () => {
    if (!canViewBranches) return;
    const current = branchRead.current;
    current.controller?.abort();
    const seq = ++current.seq;
    const controller = new AbortController();
    current.controller = controller;
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const items = await branchesApi.listBranches(restaurantId, { signal: controller.signal });
      if (branchRead.current.seq !== seq) return;
      setBranches({ status: 'ok', items, fresh: true, reloadFailed: false });
    } catch (error) {
      if (branchRead.current.seq !== seq) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      if (isRefused(error)) {
        setBranches({ status: 'denied' });
        return;
      }
      // A failed (or timed-out) reload keeps nothing current: the old list stays only as an explicit stale state.
      setBranches((previous) =>
        previous.status === 'ok' ? { ...previous, fresh: false, reloadFailed: true } : { status: 'failed' },
      );
    } finally {
      window.clearTimeout(timeout);
    }
  }, [restaurantId, canViewBranches]);

  useEffect(() => {
    // `queueMicrotask`: the established way (LanguagesWorkspace, MenuWorkspace) to satisfy `set-state-in-effect`, which
    // traces into the loader; the loader itself is race-safe by construction (sequence number + abort).
    queueMicrotask(() => {
      void loadBranches();
    });
    const reads = branchRead.current;
    return () => {
      reads.seq += 1; // an answer arriving after unmount is superseded
      reads.controller?.abort();
    };
  }, [loadBranches]);

  // --- The primary connection (existing GET .../whatsapp-tracking/connection) ------------------------------
  const shouldRead = entitled && primary !== null && orderingEnabled && canReadConnection;
  // The answer belongs to the restaurant + number + permission it was read for; under any other key the status is "reading".
  const readKey = `${restaurantId}:${primary ?? ''}:${canReadConnection ? 'r' : '-'}`;
  const read: ConnectionRead = readSnapshot && readSnapshot.key === readKey ? readSnapshot.read : { state: 'loading' };
  const readController = useRef<AbortController | null>(null);
  const lastResultAt = useRef(0);
  const lastReadKey = useRef<string | null>(null);
  const refreshConnection = useCallback(async () => {
    readController.current?.abort();
    const controller = new AbortController();
    readController.current = controller;
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const connection = await getDashboardConnection(restaurantId, controller.signal);
      if (readController.current !== controller) return;
      lastResultAt.current = Date.now();
      setReadSnapshot({ key: readKey, read: { state: 'ok', connection } });
    } catch (error) {
      if (readController.current !== controller) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      // Superseded or invalidated (a pairing write, a primary-number change): a newer read or the "pairing" state owns
      // the status now. Only a timeout of this very read is a failure.
      if (isAbort(error) && !timedOut) return;
      // A refused read means the member's authority changed: show nothing about the connection. Any other failure is
      // "unavailable", never silently "not linked".
      setReadSnapshot({ key: readKey, read: { state: isRefused(error) ? 'denied' : 'failed' } });
    } finally {
      window.clearTimeout(timeout);
    }
  }, [restaurantId, readKey]);

  useEffect(() => {
    // The number (or scope) this screen reads for changed: a shared read still in flight was started for the old one,
    // so cancel it before reading again. Done before subscribing, so it triggers no second read of its own.
    const previousKey = lastReadKey.current;
    lastReadKey.current = readKey;
    if (previousKey !== null && previousKey !== readKey) invalidateDashboardConnection(restaurantId);
    if (!shouldRead) {
      readController.current?.abort();
      return;
    }
    // Same `queueMicrotask` pattern as above; the controller ref makes a superseded read harmless.
    queueMicrotask(() => {
      void refreshConnection();
    });
    // A pairing write (the card below) makes the status unknown until it settles; then re-read once.
    const unsubscribe = subscribeDashboardConnection(restaurantId, (mutationPending) => {
      if (mutationPending) {
        readController.current?.abort();
        setReadSnapshot({ key: readKey, read: { state: 'pending' } });
      } else {
        void refreshConnection();
      }
    });
    // Any other consumer's completed read (the pairing card polls on its own schedule) is the same truth: take it, so
    // the two never disagree and nothing is requested twice.
    const unsubscribeResults = subscribeDashboardConnectionResults(restaurantId, (connection) => {
      lastResultAt.current = Date.now();
      setReadSnapshot({ key: readKey, read: { state: 'ok', connection } });
    });
    // ... and so is another consumer's FAILED or refused read: it contradicts the answer on screen, so the old "verified"
    // must not survive it (never "not linked" for a failure, never silently kept).
    const unsubscribeFailures = subscribeDashboardConnectionFailures(restaurantId, (error) => {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setReadSnapshot({ key: readKey, read: { state: isRefused(error) ? 'denied' : 'failed' } });
    });
    return () => {
      unsubscribe();
      unsubscribeResults();
      unsubscribeFailures();
      readController.current?.abort();
    };
  }, [shouldRead, restaurantId, readKey, refreshConnection]);

  // Provider-side changes (a device unlinked from the phone, a session expiring) have no push channel: re-read while the
  // screen is visible and nothing else has answered recently. Bounded: one request per window at most.
  const readState = read.state;
  useEffect(() => {
    if (!shouldRead || readState === 'denied') return;
    const due = () =>
      connectionPollDue({
        visible: document.visibilityState === 'visible',
        now: Date.now(),
        lastResultAt: lastResultAt.current,
        readState,
      });
    const timer = window.setInterval(() => {
      if (due()) void refreshConnection();
    }, POLL_CHECK_MS);
    const onVisible = () => {
      if (due()) void refreshConnection();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [shouldRead, readState, refreshConnection]);

  // Branch data counts only while this member may see it (a permission lost mid-session hides what was loaded).
  const branchItems = useMemo(
    () => (canViewBranches && branches.status === 'ok' ? branches.items : []),
    [canViewBranches, branches],
  );
  const branchesFresh = branches.status === 'ok' && branches.fresh;
  // Every Branch answer names the Restaurant number it was resolved against. A FRESH list that disagrees with the number
  // this page holds means the number changed somewhere else: neither side is trusted until the page is reloaded.
  const numberConflict = branchesFresh && branchListDisagrees(branchItems, primary);
  const listCurrent = branchesFresh && !numberConflict;
  const primaryStatus = derivePrimaryStatus({ entitled, primaryNumber: primary, orderingEnabled, canReadConnection, read, numberConflict });
  const rows = useMemo(
    () => (branches.status === 'ok' ? deriveBranchRows(branchItems, primary, primaryStatus, listCurrent) : []),
    [branches.status, branchItems, primary, primaryStatus, listCurrent],
  );
  const itemsById = useMemo(() => new Map(branchItems.map((item) => [item.id, item])), [branchItems]);
  const followers = inheritingCount(rows);
  const routingOnly = routingOnlyCount(rows);
  const primaryBadge = PRIMARY_BADGE[primaryStatus];
  const displayNameOf = (branch: BranchItem) => localizedName(branch, locale);

  function showFeedback(variant: StaffFeedbackVariant, message: string) {
    setFeedback({ variant, message });
  }

  function reloadBranches() {
    setBranches((previous) => (previous.status === 'ok' ? { ...previous, fresh: false, reloadFailed: false } : { status: 'loading' }));
    void loadBranches();
  }

  function handlePrimarySaved(next: string | null) {
    setPrimary(next);
    // Removing the primary number switches WhatsApp ordering off on the Backend (it cannot work without it).
    if (next === null) setOrderingEnabled(false);
    // Everything read before this write is about the OLD number: the Branch list (inherited numbers follow the primary)
    // and the connection status (the key change below drops it and invalidates any read still in flight). Mark the list
    // stale at once and read it again.
    setBranches((previous) => (previous.status === 'ok' ? { ...previous, fresh: false, reloadFailed: false } : previous));
    setPrimaryDialog(false);
    showFeedback('success', next === null ? t('waMgmt.primary.dialog.cleared') : t('waMgmt.primary.dialog.saved'));
    void loadBranches();
    router.refresh(); // the shell and the help assistant read the Membership again
    restoreFocus();
  }

  function handleBranchSaved(saved: BranchItem, message: 'saved' | 'resetDone') {
    setBranches((current) =>
      current.status === 'ok'
        ? { ...current, items: current.items.map((item) => (item.id === saved.id ? saved : item)) }
        : current,
    );
    setBranchDialog(null);
    showFeedback('success', t(message === 'saved' ? 'waMgmt.branch.dialog.saved' : 'waMgmt.branch.dialog.resetDone'));
    restoreFocus();
  }

  function openBranch(row: BranchWhatsappRow, mode: BranchNumberMode) {
    const branch = itemsById.get(row.id);
    if (!branch) return;
    rememberOpener();
    setBranchDialog({ branch, mode });
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 sm:gap-6" data-testid="wa-management">
      <SettingsBackLink restaurantId={restaurantId} />
      <PageHeader title={t('waMgmt.title')} description={t('waMgmt.description')} />
      <StaffFeedbackToast message={feedback?.message ?? null} variant={feedback?.variant} onDismiss={() => setFeedback(null)} />

      <section aria-labelledby="wa-explain-title" className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
        <h2 id="wa-explain-title" className="text-base font-semibold text-foreground">{t('waMgmt.explain.title')}</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-info/25 bg-info-soft/60 p-3.5" data-testid="wa-explain-routing">
            <h3 className="text-sm font-semibold text-foreground">{t('waMgmt.explain.routing.title')}</h3>
            <p className="mt-1 text-sm leading-6 text-foreground/90">{t('waMgmt.explain.routing.body')}</p>
          </div>
          <div className="rounded-lg border border-success/25 bg-success-soft/60 p-3.5" data-testid="wa-explain-tracking">
            <h3 className="text-sm font-semibold text-foreground">{t('waMgmt.explain.tracking.title')}</h3>
            <p className="mt-1 text-sm leading-6 text-foreground/90">{t('waMgmt.explain.tracking.body')}</p>
          </div>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">{t('waMgmt.explain.note')}</p>
        <p className="mt-1 text-xs font-medium leading-5 text-foreground" data-testid="wa-explain-today">{t('waMgmt.explain.today')}</p>
      </section>

      {!canEditBranchNumbers || !canManageRestaurant ? (
        <Alert variant="info">
          <span data-testid="wa-read-only">{t('waMgmt.branches.readOnly')}</span>
        </Alert>
      ) : null}

      <SectionCard title={t('waMgmt.primary.title')} description={t('waMgmt.primary.help')}>
        <div className="flex flex-wrap items-start justify-between gap-3" data-testid="wa-primary">
          <div className="min-w-0">
            <p className="text-xl font-bold text-foreground" data-testid="wa-primary-number">
              {primary ? <bdi dir="ltr">{primary}</bdi> : <span className="text-base font-semibold">{t('waMgmt.primary.none')}</span>}
            </p>
            {followers > 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">{tp('waMgmt.primary.followers', followers)}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" data-testid="wa-primary-status">
              <Badge variant={primaryBadge.variant} dot>{t(primaryBadge.label)}</Badge>
            </span>
            {canManageRestaurant ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                data-testid="wa-primary-edit"
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  setPrimaryDialog(true);
                }}
              >
                {primary ? t('waMgmt.primary.edit') : t('waMgmt.primary.add')}
              </Button>
            ) : null}
          </div>
        </div>
        {primaryBadge.help ? (
          <p className="mt-3 text-sm leading-6 text-muted-foreground" data-testid="wa-primary-help">{t(primaryBadge.help)}</p>
        ) : null}
        {primaryStatus === 'STALE' ? (
          <div className="mt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="max-lg:min-h-11"
              data-testid="wa-reload-numbers"
              onClick={() => {
                router.refresh();
                reloadBranches();
              }}
            >
              {t('waMgmt.status.reload')}
            </Button>
          </div>
        ) : shouldRead && primaryStatus !== 'NOT_VISIBLE' && primaryStatus !== 'PAIRING' ? (
          <div className="mt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="max-lg:min-h-11"
              data-testid="wa-refresh-status"
              onClick={() => void refreshConnection()}
            >
              {t('waMgmt.status.refresh')}
            </Button>
          </div>
        ) : null}
        {!canManageRestaurant ? <p className="mt-3 text-xs text-muted-foreground">{t('waMgmt.primary.readOnly')}</p> : null}
      </SectionCard>

      <SectionCard title={t('waMgmt.branches.title')} description={t('waMgmt.branches.description')}>
        {!canViewBranches || branches.status === 'denied' ? (
          <p className="text-sm text-muted-foreground" data-testid="wa-branches-denied">{t('waMgmt.branches.noAccess')}</p>
        ) : branches.status === 'loading' ? (
          <LoadingState />
        ) : branches.status === 'failed' ? (
          <div className="flex flex-col items-start gap-3">
            <Alert variant="error">{t('waMgmt.branches.loadFailed')}</Alert>
            <Button type="button" variant="secondary" className="min-h-11" onClick={reloadBranches}>
              {t('waMgmt.branches.retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('waMgmt.branches.empty')}</p>
        ) : (
          <>
            {branches.reloadFailed ? (
              <div className="mb-3 flex flex-col items-start gap-3" data-testid="wa-branches-stale">
                <Alert variant="error">{t('waMgmt.branches.reloadFailed')}</Alert>
                <Button type="button" variant="secondary" className="min-h-11" data-testid="wa-branches-retry" onClick={reloadBranches}>
                  {t('waMgmt.branches.retry')}
                </Button>
              </div>
            ) : !branches.fresh ? (
              <div className="mb-3" data-testid="wa-branches-refreshing">
                <Alert variant="info">{t('waMgmt.branches.refreshing')}</Alert>
              </div>
            ) : null}
            {listCurrent ? (
              <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" data-testid="wa-summary">
                {followers > 0 ? <span>{tp('waMgmt.summary.inheriting', followers)}</span> : null}
                {routingOnly > 0 ? <span>{tp('waMgmt.summary.routingOnly', routingOnly)}</span> : null}
              </div>
            ) : null}
            <div
              aria-hidden="true"
              className="hidden grid-cols-[1.1fr_1.3fr_1.4fr_auto] gap-4 border-b border-border px-1 pb-2 text-xs font-semibold text-muted-foreground lg:grid"
            >
              <span>{t('waMgmt.col.branch')}</span>
              <span>{t('waMgmt.col.number')}</span>
              <span>{t('waMgmt.col.tracking')}</span>
              <span className="min-w-[11rem]">{t('waMgmt.col.actions')}</span>
            </div>
            <ul className="flex flex-col gap-3 lg:gap-0" data-testid="wa-branch-list">
              {rows.map((row) => (
                <BranchRow
                  key={row.id}
                  row={row}
                  primaryStatus={primaryStatus}
                  canEdit={canEditBranchNumbers}
                  editable={listCurrent}
                  onEdit={(mode) => openBranch(row, mode)}
                  displayName={itemsById.get(row.id) ? displayNameOf(itemsById.get(row.id)!) : row.name}
                />
              ))}
            </ul>
          </>
        )}
        <p className="mt-4 text-xs leading-5 text-muted-foreground">{t('waMgmt.guest')}</p>
      </SectionCard>

      {entitled && canReadConnection ? (
        <section aria-label={t('waMgmt.connection.title')} className="flex flex-col gap-2" data-testid="wa-connection">
          <h2 className="text-base font-semibold text-foreground">{t('waMgmt.connection.title')}</h2>
          <p className="text-sm text-muted-foreground">{t('waMgmt.connection.help')}</p>
          <WhatsappConnectionCard
            key={`${restaurantId}:${primary ?? ''}:${orderingEnabled}`}
            restaurantId={restaurantId}
            hasWhatsappNumber={primary !== null}
            orderingEnabled={orderingEnabled}
            canManage={canManageRestaurant}
            expectedNumber={primary}
          />
        </section>
      ) : entitled ? (
        <p className="text-sm text-muted-foreground">{t('waMgmt.connection.noAccess')}</p>
      ) : null}

      {primaryDialog ? (
        <PrimaryNumberDialog
          restaurantId={restaurantId}
          current={primary}
          inheritingBranches={followers}
          linked={primaryStatus === 'VERIFIED'}
          onClose={() => {
            setPrimaryDialog(false);
            restoreFocus();
          }}
          onSaved={handlePrimarySaved}
        />
      ) : null}
      {branchDialog ? (
        <BranchNumberDialog
          restaurantId={restaurantId}
          branch={branchDialog.branch}
          mode={branchDialog.mode}
          primaryNumber={primary}
          onClose={() => {
            setBranchDialog(null);
            restoreFocus();
          }}
          onSaved={handleBranchSaved}
        />
      ) : null}
    </div>
  );
}

function BranchRow({
  row,
  displayName,
  primaryStatus,
  canEdit,
  editable,
  onEdit,
}: {
  row: BranchWhatsappRow;
  displayName: string;
  primaryStatus: PrimaryStatus;
  canEdit: boolean;
  /** False while the Branch list is not current: an edit would be built on numbers that may no longer be true. */
  editable: boolean;
  onEdit: (mode: BranchNumberMode) => void;
}) {
  const { t } = useStaffI18n();
  const tracking = TRACKING_BADGE[row.tracking];
  const routingLabel: MessageKey =
    row.routing === 'INHERITED'
      ? 'waMgmt.routing.inherited'
      : row.routing === 'CUSTOM'
        ? 'waMgmt.routing.custom'
        : row.routing === 'CUSTOM_SAME'
          ? 'waMgmt.routing.customSame'
          : 'waMgmt.routing.none';
  const helpKey: MessageKey =
    row.tracking === 'VERIFIED'
      ? 'waMgmt.tracking.help.verified'
      : row.tracking === 'SAME_NUMBER_NOT_VERIFIED'
        ? 'waMgmt.tracking.help.sameNotVerified'
        : row.tracking === 'ROUTING_ONLY'
          ? 'waMgmt.tracking.help.routingOnly'
          : row.tracking === 'STALE'
            ? 'waMgmt.tracking.help.stale'
            : 'waMgmt.tracking.help.noDestination';
  const primaryLabel = t(PRIMARY_BADGE[primaryStatus].label);
  const hasOverride = row.override !== null;
  return (
    <li
      data-testid={`wa-branch-${row.id}`}
      data-routing={row.routing}
      data-tracking={row.tracking}
      className="flex flex-col gap-2 rounded-xl border border-border p-3.5 lg:grid lg:grid-cols-[1.1fr_1.3fr_1.4fr_auto] lg:items-start lg:gap-4 lg:rounded-none lg:border-0 lg:border-b lg:px-1 lg:py-3.5"
    >
      <div className="min-w-0">
        <span className="text-xs font-semibold text-muted-foreground lg:sr-only">{t('waMgmt.col.branch')}</span>
        <p dir="auto" className="font-semibold text-foreground">{displayName}</p>
        {!row.active ? <Badge variant="neutral">{t('waMgmt.branch.inactive')}</Badge> : null}
      </div>
      <div className="min-w-0">
        <span className="text-xs font-semibold text-muted-foreground lg:sr-only">{t('waMgmt.col.number')}</span>
        <p className="font-semibold text-foreground" data-testid="wa-branch-number">
          {row.effectiveNumber ? <bdi dir="ltr">{row.effectiveNumber}</bdi> : t('branches.whatsapp.none')}
        </p>
        <p className="text-xs text-muted-foreground" data-testid="wa-branch-routing">{t(routingLabel)}</p>
      </div>
      <div className="min-w-0">
        <span className="text-xs font-semibold text-muted-foreground lg:sr-only">{t('waMgmt.col.tracking')}</span>
        <div>
          <Badge variant={tracking.variant} dot>{t(tracking.label)}</Badge>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground" data-testid="wa-branch-help">
          {t(helpKey, { status: primaryLabel })}
        </p>
      </div>
      <div className="flex flex-wrap gap-2 lg:min-w-[11rem] lg:flex-col lg:items-stretch">
        {canEdit ? (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11"
              data-testid={`wa-branch-edit-${row.id}`}
              disabled={!editable}
              aria-label={t(hasOverride ? 'waMgmt.branch.editFor' : 'waMgmt.branch.setFor', { name: displayName })}
              onClick={() => onEdit('edit')}
            >
              {t(hasOverride ? 'waMgmt.branch.edit' : 'waMgmt.branch.set')}
            </Button>
            {hasOverride ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-11"
                data-testid={`wa-branch-reset-${row.id}`}
                disabled={!editable}
                aria-label={t('waMgmt.branch.resetFor', { name: displayName })}
                onClick={() => onEdit('reset')}
              >
                {t('waMgmt.branch.reset')}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    </li>
  );
}
