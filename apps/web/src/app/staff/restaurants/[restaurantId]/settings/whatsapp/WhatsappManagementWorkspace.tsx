'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import type { MessageKey } from '../../../../../../lib/i18n/messages';
import * as branchesApi from '../../../../../../lib/branches/api';
import type { BranchItem } from '../../../../../../lib/branches/types';
import { localizedName } from '../../../../../../lib/i18n/localized-name';
import { isUnauthenticatedError, redirectToLogin } from '../../../../../../lib/menu/error-message';
import {
  getDashboardConnection,
  subscribeDashboardConnection,
} from '../../../../../../lib/whatsapp-tracking/d1-get-connection';
import {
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
  NOT_ENTITLED: { variant: 'neutral', label: 'waMgmt.status.notEntitled', help: 'waMgmt.status.help.notEntitled' },
  NO_NUMBER: { variant: 'warning', label: 'waMgmt.status.noNumber', help: 'waMgmt.status.help.noNumber' },
  ORDERING_OFF: { variant: 'neutral', label: 'waMgmt.status.orderingOff', help: 'waMgmt.status.help.orderingOff' },
  NOT_VISIBLE: { variant: 'neutral', label: 'waMgmt.status.notVisible', help: 'waMgmt.status.help.notVisible' },
  NOT_CONFIGURED: { variant: 'neutral', label: 'waMgmt.status.notConfigured', help: 'waMgmt.status.help.notConfigured' },
  UNAVAILABLE: { variant: 'warning', label: 'waMgmt.status.unavailable', help: 'waMgmt.status.help.unavailable' },
  NOT_LINKED: { variant: 'warning', label: 'waMgmt.status.notLinked', help: 'waMgmt.status.help.notLinked' },
  VERIFIED: { variant: 'success', label: 'waMgmt.status.verified', help: 'waMgmt.status.help.verified' },
};

const TRACKING_BADGE: Record<TrackingKind, { variant: BadgeVariant; label: MessageKey }> = {
  VERIFIED: { variant: 'success', label: 'waMgmt.tracking.verified' },
  SAME_NUMBER_NOT_VERIFIED: { variant: 'warning', label: 'waMgmt.tracking.sameNotVerified' },
  ROUTING_ONLY: { variant: 'neutral', label: 'waMgmt.tracking.routingOnly' },
  NO_DESTINATION: { variant: 'warning', label: 'waMgmt.tracking.noDestination' },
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

type BranchesState = { status: 'loading' } | { status: 'failed' } | { status: 'ok'; items: BranchItem[] };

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
  const [branches, setBranches] = useState<BranchesState>(canViewBranches ? { status: 'loading' } : { status: 'ok', items: [] });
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
  const loadBranches = useCallback(async () => {
    if (!canViewBranches) return;
    try {
      const items = await branchesApi.listBranches(restaurantId);
      setBranches({ status: 'ok', items });
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      setBranches((current) => (current.status === 'ok' ? current : { status: 'failed' }));
    }
  }, [restaurantId, canViewBranches]);

  useEffect(() => {
    // `queueMicrotask`: the established way (LanguagesWorkspace, MenuWorkspace) to satisfy `set-state-in-effect`, which
    // traces into the loader; the loader itself is race-safe by construction (it only ever replaces the list).
    queueMicrotask(() => {
      void loadBranches();
    });
  }, [loadBranches]);

  // --- The primary connection (existing GET .../whatsapp-tracking/connection) ------------------------------
  const shouldRead = entitled && primary !== null && orderingEnabled && canReadConnection;
  // The answer belongs to the restaurant + number it was read for; under any other key the status is "reading".
  const readKey = `${restaurantId}:${primary ?? ''}`;
  const read: ConnectionRead = readSnapshot && readSnapshot.key === readKey ? readSnapshot.read : { state: 'loading' };
  const readController = useRef<AbortController | null>(null);
  const refreshConnection = useCallback(async () => {
    readController.current?.abort();
    const controller = new AbortController();
    readController.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const connection = await getDashboardConnection(restaurantId, controller.signal);
      if (readController.current === controller) setReadSnapshot({ key: readKey, read: { state: 'ok', connection } });
    } catch (error) {
      if (readController.current !== controller) return;
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      // A failed read is "unavailable", never silently "not linked".
      setReadSnapshot({ key: readKey, read: { state: 'failed' } });
    } finally {
      window.clearTimeout(timeout);
    }
  }, [restaurantId, readKey]);

  useEffect(() => {
    if (!shouldRead) {
      readController.current?.abort();
      return;
    }
    // Same `queueMicrotask` pattern as above; the controller ref makes a superseded read harmless.
    queueMicrotask(() => {
      void refreshConnection();
    });
    // A pairing write (the card below) invalidates the status; re-read once it settles.
    const unsubscribe = subscribeDashboardConnection(restaurantId, (mutationPending) => {
      if (!mutationPending) void refreshConnection();
    });
    return () => {
      unsubscribe();
      readController.current?.abort();
    };
  }, [shouldRead, restaurantId, refreshConnection]);

  const primaryStatus = derivePrimaryStatus({ entitled, primaryNumber: primary, orderingEnabled, canReadConnection, read });
  const rows = useMemo(
    () => (branches.status === 'ok' ? deriveBranchRows(branches.items, primary, primaryStatus) : []),
    [branches, primary, primaryStatus],
  );
  const itemsById = useMemo(
    () => new Map(branches.status === 'ok' ? branches.items.map((item) => [item.id, item]) : []),
    [branches],
  );
  const followers = inheritingCount(rows);
  const routingOnly = routingOnlyCount(rows);
  const primaryBadge = PRIMARY_BADGE[primaryStatus];
  const displayNameOf = (branch: BranchItem) => localizedName(branch, locale);

  function showFeedback(variant: StaffFeedbackVariant, message: string) {
    setFeedback({ variant, message });
  }

  function handlePrimarySaved(next: string | null) {
    setPrimary(next);
    // Removing the primary number switches WhatsApp ordering off on the Backend (it cannot work without it).
    if (next === null) setOrderingEnabled(false);
    setPrimaryDialog(false);
    showFeedback('success', next === null ? t('waMgmt.primary.dialog.cleared') : t('waMgmt.primary.dialog.saved'));
    void loadBranches(); // every inheriting Branch's effective number follows the primary number
    router.refresh(); // the shell and the help assistant read the Membership again
    restoreFocus();
  }

  function handleBranchSaved(saved: BranchItem, message: 'saved' | 'resetDone') {
    setBranches((current) =>
      current.status === 'ok'
        ? { status: 'ok', items: current.items.map((item) => (item.id === saved.id ? saved : item)) }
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
        {primaryStatus === 'UNAVAILABLE' || primaryStatus === 'NOT_LINKED' ? (
          <div className="mt-3">
            <Button type="button" variant="secondary" size="sm" className="max-lg:min-h-11" onClick={() => void refreshConnection()}>
              {t('waMgmt.status.refresh')}
            </Button>
          </div>
        ) : null}
        {!canManageRestaurant ? <p className="mt-3 text-xs text-muted-foreground">{t('waMgmt.primary.readOnly')}</p> : null}
      </SectionCard>

      <SectionCard title={t('waMgmt.branches.title')} description={t('waMgmt.branches.description')}>
        {!canViewBranches ? (
          <p className="text-sm text-muted-foreground">{t('waMgmt.branches.noAccess')}</p>
        ) : branches.status === 'loading' ? (
          <LoadingState />
        ) : branches.status === 'failed' ? (
          <div className="flex flex-col items-start gap-3">
            <Alert variant="error">{t('waMgmt.branches.loadFailed')}</Alert>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              onClick={() => {
                setBranches({ status: 'loading' });
                void loadBranches();
              }}
            >
              {t('waMgmt.branches.retry')}
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('waMgmt.branches.empty')}</p>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground" data-testid="wa-summary">
              {followers > 0 ? <span>{tp('waMgmt.summary.inheriting', followers)}</span> : null}
              {routingOnly > 0 ? <span>{tp('waMgmt.summary.routingOnly', routingOnly)}</span> : null}
            </div>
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
  onEdit,
}: {
  row: BranchWhatsappRow;
  displayName: string;
  primaryStatus: PrimaryStatus;
  canEdit: boolean;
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
