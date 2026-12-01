import type { GenericQr } from '../qr/api';
import type { OrderListItem } from '../orders/types';
import { elapsedMinutes, PENDING_LATE_MINUTES } from '../orders/order-views.ts';
import type { TableBoardRow } from '../table-sessions/types';
import type { DashboardAccess } from './access.ts';
import type { DashboardDestinations } from './destinations.ts';

export type ActionQueueKey = 'pending' | 'ready' | 'tables-pending' | 'qr-none' | 'qr-inactive' | 'no-tables';

/** A semantic queue entry; the component supplies icon and copy. `href: null` = shown without a link. */
export interface ActionQueueItem {
  key: ActionQueueKey;
  tone: 'danger' | 'warning' | 'info';
  count?: number;
  /** Creation time of the oldest order behind a pending / ready entry (age is order creation age, never READY age). */
  oldestCreatedAt?: string;
  href: string | null;
  /** tables-pending: how many Branches the waiting tables span. */
  branchCount?: number;
  /** tables-pending: the member can accept orders, so the copy may tell them to open the table. */
  canAccept?: boolean;
}

export interface ActionQueueSource {
  name: 'orders' | 'board' | 'metrics' | 'previous' | 'qr';
  busy: boolean;
  status: 'loading' | 'success' | 'empty' | 'failure' | 'stale';
}

export interface ActionQueue {
  items: ActionQueueItem[];
  /** A source the queue depends on has not answered yet. */
  loading: boolean;
  /** The queue cannot claim "all clear": a source is missing, refreshing, failed or stale, or not readable by this member. */
  incomplete: boolean;
}

const oldest = (rows: OrderListItem[]) =>
  rows.reduce<OrderListItem | null>(
    (current, order) => (current === null || new Date(order.createdAt) < new Date(current.createdAt) ? order : current),
    null,
  );

/**
 * What needs the member's attention, from real sources only. One entry per kind of work:
 * - Pending orders appear ONCE. The Orders entry owns them; a table-session entry for the same orders exists only
 *   for a member who cannot read orders (sessions only), and then it is not a link into a page that refuses them.
 * - Every link comes from `DashboardDestinations`, so it exists only when the destination admits the member.
 * - Unknown data (`orders` / `board` null after a failed or uncertain read) produces no entry and no all-clear.
 * - Kitchen is deliberately not a queue entry: there is no Kitchen workload source, so no count is invented.
 */
export function buildActionQueue(input: {
  access: DashboardAccess;
  destinations: DashboardDestinations;
  /** `null` when unknown (loading, failed, or an old empty result being refreshed). */
  orders: OrderListItem[] | null;
  /** Active session rows, most urgent first (`sortActiveRows`); `null` when unknown. */
  activeRows: TableBoardRow[] | null;
  /** Whether the full board is known (an empty board with `manageTables` means "no tables yet"). */
  boardRowCount: number | null;
  qr: GenericQr | null | undefined;
  now: Date;
  sources: ActionQueueSource[];
  /** The setup guide is showing: it already covers "no QR" and "no tables". */
  setupVisible: boolean;
}): ActionQueue {
  const { access, destinations: dest } = input;
  const items: ActionQueueItem[] = [];

  const pending = (input.orders ?? []).filter((order) => order.status === 'PENDING');
  const ready = (input.orders ?? []).filter((order) => order.status === 'READY');
  const oldestPending = oldest(pending);
  if (access.orders && oldestPending) {
    items.push({
      key: 'pending',
      tone: elapsedMinutes(oldestPending.createdAt, input.now) >= PENDING_LATE_MINUTES ? 'danger' : 'warning',
      count: pending.length,
      oldestCreatedAt: oldestPending.createdAt,
      href: dest.pendingOrders,
    });
  }
  const oldestReady = oldest(ready);
  if (access.orders && oldestReady) {
    items.push({
      key: 'ready',
      tone: 'warning',
      count: ready.length,
      oldestCreatedAt: oldestReady.createdAt,
      href: dest.handoff,
    });
  }

  const waiting = (input.activeRows ?? []).filter((row) => row.openSession!.pendingOrderCount > 0);
  if (!access.orders && access.sessions && waiting.length > 0) {
    const branches = new Set(waiting.map((row) => row.branch.id));
    items.push({
      key: 'tables-pending',
      tone: 'warning',
      count: waiting.length,
      // Rows are most-urgent first: the Tables workspace opens on the Branch of the most urgent waiting table.
      href: dest.tablesInBranch(waiting[0].branch.id),
      branchCount: branches.size,
      canAccept: access.acceptOrders,
    });
  }

  if (dest.qrSettings && access.manageRestaurant && input.qr === null && !input.setupVisible) {
    items.push({ key: 'qr-none', tone: 'info', href: dest.qrSettings });
  }
  if (dest.qrSettings && access.manageRestaurant && input.qr && input.qr.status === 'INACTIVE') {
    items.push({ key: 'qr-inactive', tone: 'warning', href: dest.qrSettings });
  }
  if (dest.tables && access.manageTables && input.boardRowCount === 0 && !input.setupVisible) {
    items.push({ key: 'no-tables', tone: 'info', href: dest.tables });
  }

  const status = (name: ActionQueueSource['name']) => input.sources.find((source) => source.name === name)?.status;
  const loading =
    (access.orders && status('orders') === 'loading') ||
    (access.sessions && status('board') === 'loading') ||
    (access.tables && status('qr') === 'loading');
  const incomplete =
    !access.orders ||
    !access.sessions ||
    !access.tables ||
    input.sources.some(
      (source) =>
        source.name !== 'metrics' &&
        source.name !== 'previous' &&
        (source.busy || source.status === 'failure' || source.status === 'stale'),
    );
  return { items, loading, incomplete };
}

export type QuickActionKey = 'kitchen' | 'soldOut' | 'tables' | 'copyLink';

/**
 * The Quick actions row: things done or opened from here that are NOT already queue entries. Pending-order work is
 * deliberately absent (the queue owns it once). Kitchen is a plain entry with no count. Copy-link needs `menu.view`
 * (the Backend route requires it), Sold-out needs full-scope `menu.manage`.
 */
export function buildQuickActions(input: {
  access: DashboardAccess;
  destinations: DashboardDestinations;
}): { key: QuickActionKey; href: string | null }[] {
  const { access, destinations } = input;
  return [
    ...(destinations.kitchen ? [{ key: 'kitchen' as const, href: destinations.kitchen }] : []),
    ...(access.manageMenu ? [{ key: 'soldOut' as const, href: null }] : []),
    ...(destinations.tables ? [{ key: 'tables' as const, href: destinations.tables }] : []),
    ...(access.viewMenu ? [{ key: 'copyLink' as const, href: null }] : []),
  ];
}
