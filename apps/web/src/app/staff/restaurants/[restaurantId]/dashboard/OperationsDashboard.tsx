'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import { RestaurantSetupPanel } from '../../../../../components/staff/RestaurantSetupPanel';
import { localizedName } from '../../../../../lib/i18n/localized-name';
import * as dashboardReads from '../../../../../lib/dashboard/reads';
import { useDashboardSource } from '../../../../../lib/dashboard/use-dashboard-source';
import { isUncertain, type SourceState } from '../../../../../lib/dashboard/source-state';
import { useStaffAttentionBadge } from '../../../../../lib/staff/use-staff-attention-badge';
import type { DashboardMetrics } from '../../../../../lib/dashboard/types';
import type { PeriodComparisonLabel } from '../../../../../lib/dashboard/range';
import { previousPeriod } from '../../../../../lib/dashboard/range';
import type { DashboardAccess } from '../../../../../lib/dashboard/access';
import { buildActionQueue, buildQuickActions, type ActionQueueItem } from '../../../../../lib/dashboard/action-queue';
import { authorizedScopeBranch, dashboardDestinations } from '../../../../../lib/dashboard/destinations';
import { liveSectionsGrid } from '../../../../../lib/dashboard/layout';
import { useNow } from '../../../../../lib/table-sessions/use-now';
import * as settingsApi from '../../../../../lib/settings/api';
import type { AuthContextBranch } from '../../../../../lib/auth/types';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';
import { IconOrders, IconQr, IconTable } from '../../../../../components/staff/icons';
import { Analysis } from './Analysis';
import { WhatsappOrdersPanel } from './WhatsappOrdersPanel';
import { WhatsappConnectionCard } from '../settings/ordering/WhatsappConnectionCard';
import { AttentionPanel, type AttentionItem } from './AttentionPanel';
import { IconAlert, IconClock, IconRefresh } from './icons';
import { LiveTables, sortActiveRows } from './LiveTables';
import { PeriodNumbers, type PeriodRange } from './PeriodNumbers';
import { QuickActions } from './QuickActions';
import { latestOrders, RecentOrders } from './RecentOrders';
import { SoldOutDialog } from './SoldOutDialog';
import { StatusStrip } from './StatusStrip';
import { useAgeLabel } from './use-age-label';

const ALL_BRANCHES = '__all__';
const arrayEmpty = (value: unknown[]) => value.length === 0;
const qrEmpty = (value: unknown) => value === null;
const metricsEmpty = (value: DashboardMetrics) => value.kpis.totalOrders === 0 && value.kpis.activeOrders === 0;

function sourceData<T>(state: SourceState<T>): T | undefined {
  return 'data' in state ? state.data : undefined;
}

const COMPARISON: Record<PeriodRange, PeriodComparisonLabel> = {
  today: 'yesterday',
  yesterday: 'dayBefore',
  last7: 'last7',
  last30: 'last30',
};

type OrderType = 'pickup' | 'delivery' | 'table';

/**
 * The operations Dashboard: what is happening and what needs doing right now,
 * above the period numbers. Live sections (orders, tables, Restaurant QR) are
 * re-read every 30 seconds while the tab is visible; all figures come from the
 * same Backend endpoints as their own workspaces, so nothing here is invented
 * client-side, and a section the member cannot use is not rendered at all.
 */
export function OperationsDashboard({
  restaurantId,
  currencyCode,
  branches,
  initialPickupEnabled,
  initialDeliveryEnabled,
  initialTableOrderingEnabled,
  channels,
  webOrigin,
  access,
  setupEligible,
  setupRole,
  whatsappConnection,
}: {
  restaurantId: string;
  currencyCode: string;
  /** Already limited by `/auth/me` to this Membership's authorized Branches. */
  branches: AuthContextBranch[];
  initialPickupEnabled: boolean;
  initialDeliveryEnabled: boolean;
  initialTableOrderingEnabled: boolean;
  /** What the platform package includes: table orders, and pickup / delivery (dashboard or WhatsApp). */
  channels: { table: boolean; pickupDelivery: boolean };
  webOrigin: string;
  access: DashboardAccess;
  setupEligible: boolean;
  setupRole: string;
  whatsappConnection: { visible: boolean; hasWhatsappNumber: boolean; orderingEnabled: boolean; canManage: boolean };
}) {
  const { t, locale, formatDateTime } = useStaffI18n();
  const now = useNow(30_000);
  const ageLabel = useAgeLabel(now);

  const [scope, setScope] = useState<string>(ALL_BRANCHES);
  const [range, setRange] = useState<PeriodRange>('today');

  const [pickupEnabled, setPickupEnabled] = useState(initialPickupEnabled);
  const [deliveryEnabled, setDeliveryEnabled] = useState(initialDeliveryEnabled);
  const [tableOrderingEnabled, setTableOrderingEnabled] = useState(initialTableOrderingEnabled);
  const [toggleBusy, setToggleBusy] = useState<OrderType | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [soldOutOpen, setSoldOutOpen] = useState(false);
  const [setupVisible, setSetupVisible] = useState(false);

  const branchId = scope === ALL_BRANCHES ? undefined : scope;
  // Every link is derived from what its destination page admits (see `lib/dashboard/destinations.ts`) and carries
  // the selected Branch only where the destination supports it. `sessions.view` alone is not Tables access.
  const destinations = dashboardDestinations({
    restaurantId,
    access,
    channels,
    branchId: authorizedScopeBranch(branchId ?? null, branches),
  });
  const ordersHref = destinations.orders;
  const tablesHref = destinations.tables;
  const qrSettingsHref = destinations.qrSettings;
  const scopedKey = JSON.stringify([restaurantId, scope]);
  const metricsKey = JSON.stringify([restaurantId, scope, range]);

  const loadOrders = useCallback((signal: AbortSignal) => dashboardReads.readOrders(restaurantId, branchId, signal), [restaurantId, branchId]);
  const loadBoard = useCallback((signal: AbortSignal) => dashboardReads.readBoard(restaurantId, branchId, signal), [restaurantId, branchId]);
  const loadMetrics = useCallback((signal: AbortSignal) => dashboardReads.readMetrics(restaurantId, { range, branchId }, signal), [restaurantId, range, branchId]);
  const loadPrevious = useCallback((signal: AbortSignal) => dashboardReads.readMetrics(restaurantId, { ...previousPeriod(range).query, branchId }, signal), [restaurantId, range, branchId]);
  const loadQr = useCallback((signal: AbortSignal) => dashboardReads.readQr(restaurantId, signal), [restaurantId]);

  const ordersSource = useDashboardSource(access.orders ? scopedKey : null, loadOrders, arrayEmpty);
  const boardSource = useDashboardSource(access.sessions ? scopedKey : null, loadBoard, arrayEmpty);
  const metricsSource = useDashboardSource(access.analytics ? metricsKey : null, loadMetrics, metricsEmpty);
  const previousSource = useDashboardSource(access.analytics ? metricsKey : null, loadPrevious, metricsEmpty);
  const qrSource = useDashboardSource(access.tables ? restaurantId : null, loadQr, qrEmpty);
  const ordersData = sourceData(ordersSource.state);
  const boardData = sourceData(boardSource.state);
  const freshOrders = ordersSource.state.status === 'success' || ordersSource.state.status === 'empty' ? ordersSource.state : null;
  useStaffAttentionBadge(Boolean(access.orders && !ordersSource.busy && freshOrders?.data.some(order => order.status === 'PENDING')), freshOrders?.lastSuccess ?? null, 45_000);
  // An old empty read cannot establish that there is still nothing to do.
  const ordersUncertain = isUncertain(ordersSource.state, ordersSource.busy);
  const boardUncertain = isUncertain(boardSource.state, boardSource.busy);
  const metricsUncertain = isUncertain(metricsSource.state, metricsSource.busy);
  const previousUncertain = isUncertain(previousSource.state, previousSource.busy);
  const qrUncertain = isUncertain(qrSource.state, qrSource.busy);
  const orders = ordersUncertain && ordersData?.length === 0 ? null : ordersData ?? null;
  const board = boardUncertain && boardData?.length === 0 ? null : boardData ?? null;
  const metrics = metricsUncertain ? null : sourceData(metricsSource.state) ?? null;
  const previous = metricsUncertain || previousUncertain ? null : sourceData(previousSource.state) ?? null;
  const qrData = sourceData(qrSource.state);
  const qr = qrUncertain && qrData === null ? undefined : qrData;
  const sources = [
    ...(access.orders ? [{ name: 'orders' as const, ...ordersSource }] : []),
    ...(access.sessions ? [{ name: 'board' as const, ...boardSource }] : []),
    ...(access.analytics ? [{ name: 'metrics' as const, ...metricsSource }, { name: 'previous' as const, ...previousSource }] : []),
    ...(access.tables ? [{ name: 'qr' as const, ...qrSource }] : []),
  ];
  const refreshing = sources.some((source) => source.busy);
  function refresh() { sources.forEach((source) => source.refresh()); }
  function changeScope(next: string) { setScope(next); }
  function changeRange(next: PeriodRange) { setRange(next); }

  async function toggleOrdering(type: OrderType, next: boolean) {
    if (toggleBusy) return;
    setToggleBusy(type);
    setToggleError(null);
    try {
      const saved = await settingsApi.updateOrderingOptions(
        restaurantId,
        type === 'pickup'
          ? { pickupEnabled: next }
          : type === 'delivery'
            ? { deliveryEnabled: next }
            : { tableOrderingEnabled: next },
      );
      setPickupEnabled(saved.pickupEnabled);
      setDeliveryEnabled(saved.deliveryEnabled);
      setTableOrderingEnabled(saved.tableOrderingEnabled);
    } catch (caught) {
      if (isUnauthenticatedError(caught)) {
        redirectToLogin();
        return;
      }
      setToggleError(describeError(caught));
    } finally {
      setToggleBusy(null);
    }
  }

  // ---- derived live state -------------------------------------------------
  const nowDate = new Date(now);
  const activeRows = sortActiveRows(board ?? []);

  // One queue, from real sources and real destinations (`lib/dashboard/action-queue.ts`): pending orders appear
  // once, unknown sources never read as all clear, and a link exists only where the destination admits the member.
  const queue = buildActionQueue({
    access,
    destinations,
    orders,
    activeRows: board === null ? null : activeRows,
    boardRowCount: board === null ? null : board.length,
    qr,
    now: nowDate,
    sources: sources.map((source) => ({ name: source.name, busy: source.busy, status: source.state.status })),
    setupVisible,
  });
  const queueIcons: Record<ActionQueueItem['key'], ReactNode> = {
    pending: <IconClock />,
    ready: <IconOrders />,
    'tables-pending': <IconTable />,
    'qr-none': <IconQr />,
    'qr-inactive': <IconAlert />,
    'no-tables': <IconTable />,
  };
  function queueCopy(item: ActionQueueItem): Pick<AttentionItem, 'title' | 'hint' | 'cta'> {
    const age = item.oldestCreatedAt ? t('ops.attention.createdAge', { age: ageLabel(item.oldestCreatedAt) }) : undefined;
    switch (item.key) {
      case 'pending':
        return { title: t('ops.attention.pending'), hint: age, cta: t('ops.attention.review') };
      case 'ready':
        return { title: t('ops.attention.ready'), hint: age, cta: t('ops.attention.review') };
      case 'tables-pending':
        return {
          title: t('ops.attention.tablesPending'),
          hint: [
            // Only a member who can accept is told to open the table to accept; read-only members get no such cue.
            item.canAccept ? t('ops.attention.tablesPendingHint') : t('ops.attention.tablesPendingReadOnly'),
            (item.branchCount ?? 1) > 1 ? t('ops.attention.tablesPendingBranches', { count: item.branchCount ?? 1 }) : null,
          ].filter(Boolean).join(' '),
          cta: t('ops.attention.review'),
        };
      case 'qr-none':
        return { title: t('ops.attention.setup.qrNone'), hint: t('ops.attention.setup.qrNoneHint'), cta: t('ops.attention.fix') };
      case 'qr-inactive':
        return { title: t('ops.attention.setup.qrInactive'), hint: t('ops.attention.setup.qrInactiveHint'), cta: t('ops.attention.fix') };
      case 'no-tables':
        return { title: t('ops.attention.setup.noTables'), hint: t('ops.attention.setup.noTablesHint'), cta: t('ops.attention.fix') };
    }
  }
  const attentionItems: AttentionItem[] = queue.items.map((item) => ({
    key: item.key,
    tone: item.tone,
    icon: queueIcons[item.key],
    count: item.count,
    href: item.href,
    ...queueCopy(item),
  }));
  const attentionLoading = queue.loading;
  const attentionIncomplete = queue.incomplete;
  const quickActions = buildQuickActions({ access, destinations });
  const showAttention = access.orders || access.sessions || attentionItems.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="-mt-3 flex items-center justify-between gap-3">
        {branches.length > 1 ? (
          <select
            value={scope}
            onChange={(event) => changeScope(event.target.value)}
            aria-label={t('orders.filter.branch')}
            className="h-11 min-w-0 max-w-full flex-1 rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-ring sm:max-w-sm sm:flex-initial lg:h-10"
          >
            <option value={ALL_BRANCHES}>{t('orders.filter.allBranches')}</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {localizedName(branch, locale)}
              </option>
            ))}
          </select>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('ops.refresh')}
            title={t('ops.refresh')}
            className="max-lg:h-11 max-lg:w-11"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <IconRefresh className={refreshing ? 'animate-spin motion-reduce:animate-none' : undefined} />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {sources.map((source) => source.state.status === 'success' || source.state.status === 'empty' ? (
          <span key={source.name}>{t('ops.source.updated', {
            source: t(`ops.source.${source.name}`),
            time: formatDateTime(new Date(source.state.lastSuccess)),
          })}</span>
        ) : null)}
      </div>

      {sources.map((source) => source.state.status === 'failure' || source.state.status === 'stale' ? (
        <Alert variant="error" key={source.name}>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{source.state.status === 'stale'
              ? t('ops.source.stale', { source: t(`ops.source.${source.name}`), time: formatDateTime(new Date(source.state.lastSuccess)) })
              : t('ops.source.failure', { source: t(`ops.source.${source.name}`) })}</span>
            <Button variant="secondary" className="px-3 py-1 text-xs max-lg:min-h-11" disabled={source.busy} onClick={source.refresh}>
              {t('common.retry')}
            </Button>
          </div>
        </Alert>
      ) : null)}

      {toggleError ? <Alert variant="error">{toggleError}</Alert> : null}

      {showAttention ? <AttentionPanel items={attentionItems} loading={attentionLoading} incomplete={attentionIncomplete} /> : null}

      {/* High-visibility self-service pairing, not buried under Ordering Settings.
          Server-side entitlement, full-branch scope and member permissions determine visibility. */}
      {whatsappConnection.visible ? (
        <WhatsappConnectionCard
          key={restaurantId}
          restaurantId={restaurantId}
          hasWhatsappNumber={whatsappConnection.hasWhatsappNumber}
          orderingEnabled={whatsappConnection.orderingEnabled}
          canManage={whatsappConnection.canManage}
        />
      ) : null}

      {/* Only eligible enrolled restaurants receive this compact, verified
          guide, after urgent operational alerts. Never synthetic demo state. */}
      {setupEligible ? <RestaurantSetupPanel
        restaurantId={restaurantId}
        mode="dashboard"
        memberRole={setupRole}
        fullRestaurantScope
        onDashboardVisibilityChange={setSetupVisible}
      /> : null}

      <QuickActions
        restaurantId={restaurantId}
        webOrigin={webOrigin}
        actions={quickActions}
        onSoldOut={access.manageMenu ? () => setSoldOutOpen(true) : null}
      />

      <StatusStrip
        pickupEnabled={pickupEnabled}
        deliveryEnabled={deliveryEnabled}
        tableOrderingEnabled={tableOrderingEnabled}
        channels={channels}
        canManage={access.manageRestaurant}
        busy={toggleBusy}
        onToggle={(type, next) => void toggleOrdering(type, next)}
        qr={access.tables ? qr : undefined}
        qrAvailability={!access.tables ? 'unauthorized' : qrSource.state.status === 'failure' || qrSource.state.status === 'stale' ? 'failed' : 'loading'}
        qrSettingsHref={qrSettingsHref}
        openSessions={access.sessions && board !== null && !(boardUncertain && activeRows.length === 0) ? activeRows.length : null}
        tableCount={access.sessions && board !== null && !(boardUncertain && activeRows.length === 0) ? board.length : null}
        tablesHref={tablesHref}
      />


      {access.sessions || access.orders ? (
        <div className={liveSectionsGrid(access.sessions, access.orders)}>
          {access.sessions ? (
            <LiveTables
              rows={activeRows}
              loading={boardSource.state.status === 'loading' || (boardSource.busy && activeRows.length === 0)}
              failed={boardSource.state.status === 'failure' || (boardSource.state.status === 'stale' && activeRows.length === 0)}
              now={now}
              tablesHref={tablesHref}
              sessionHref={destinations.tableSession}
              showMoney={access.money}
              branches={branches}
            />
          ) : null}
          {access.orders && ordersHref ? (
            <RecentOrders
              orders={latestOrders(orders ?? [])}
              loading={ordersSource.state.status === 'loading' || (ordersSource.busy && orders === null)}
              failed={ordersSource.state.status === 'failure' || (ordersSource.state.status === 'stale' && orders === null)}
              now={now}
              ordersHref={ordersHref}
              orderHref={destinations.orderRow}
              showMoney={access.money}
            />
          ) : null}
        </div>
      ) : null}

      {access.whatsappTracking ? <WhatsappOrdersPanel restaurantId={restaurantId} canReadConnection={access.whatsappConnectionView} /> : null}

      {access.analytics ? (
        <div className="flex flex-col gap-4">
          <PeriodNumbers
            range={range}
            onRangeChange={changeRange}
            metrics={metrics}
            failed={metricsSource.state.status === 'failure' || (metricsSource.state.status === 'stale' && metrics === null)}
            previous={previous}
            currencyCode={currencyCode}
            comparison={COMPARISON[range]}
          />
          {metrics ? <Analysis metrics={metrics} currencyCode={currencyCode} /> : null}
        </div>
      ) : null}

      <SoldOutDialog
        open={soldOutOpen}
        restaurantId={restaurantId}
        onClose={() => setSoldOutOpen(false)}
      />
    </div>
  );
}
