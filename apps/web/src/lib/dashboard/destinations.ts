import type { OrderListItem } from '../orders/types';
import { handoffSearch } from '../orders/handoff-url.ts';
import type { DashboardAccess } from './access.ts';

/**
 * Every Dashboard link is derived here, once, from what the DESTINATION page itself admits. A `null` means the
 * member would land on a permission / package message there, so the Dashboard offers no link (the information, if
 * the member may read it, is shown without one). The guards mirrored here, from the destination pages:
 *
 * - Orders and Handoff (`orders/page.tsx`): `orders.view` and a package that receives orders  = `access.orders`.
 * - Kitchen (`kitchen/page.tsx`): `kitchen.view` and the Kitchen package feature             = `access.kitchen`.
 * - Tables (`tables/page.tsx`): table ordering in the package AND `tables.view`              = `channels.table && access.tables`.
 *   `sessions.view` alone is NOT enough: the live board is readable on the Dashboard, but the Tables page refuses it.
 * - Restaurant QR settings (`settings/guest-qr/page.tsx`): `restaurant.view` AND `tables.view` = `access.settings && access.tables`.
 *
 * Branch context: `branchId` is the Dashboard's selected scope, already one of the Membership's authorized Branches
 * (it comes from the Branch selector built from `/auth/me`). Orders, Handoff and Tables accept it as `?branch=`
 * (see `lib/staff/branch-scope-url.ts`); Kitchen has no Branch URL parameter, so none is added.
 */
export interface DashboardDestinations {
  /** The Orders workspace in the selected Branch scope. */
  orders: string | null;
  /** Pending orders, oldest first, in the selected Branch scope. */
  pendingOrders: string | null;
  /** The Handoff queue in the selected Branch scope. */
  handoff: string | null;
  kitchen: string | null;
  /** The Tables workspace in the selected Branch scope. */
  tables: string | null;
  qrSettings: string | null;
  /** The Tables workspace for one specific Branch (a Branch the member's rows came from), or `null`. */
  tablesInBranch: (branchId: string) => string | null;
  /** One Table Session in the Tables workspace (the workspace switches to that session's own Branch), or `null`. */
  tableSession: (sessionId: string) => string | null;
  /** The row link of a recent order: READY opens Handoff with the order and its own Branch, others open the order. */
  orderRow: (order: Pick<OrderListItem, 'id' | 'status' | 'branch'>) => string | null;
}

export function dashboardDestinations(input: {
  restaurantId: string;
  access: DashboardAccess;
  channels: { table: boolean };
  /** The selected scope: one authorized Branch id, or `null` for all authorized Branches. */
  branchId: string | null;
}): DashboardDestinations {
  const { access, branchId } = input;
  const base = `/staff/restaurants/${input.restaurantId}`;
  const branchQuery = (id: string | null) => (id ? `branch=${encodeURIComponent(id)}` : '');
  const join = (path: string, ...parts: string[]) => {
    const query = parts.filter((part) => part !== '').join('&');
    return query === '' ? path : `${path}?${query}`;
  };

  const ordersRoot = access.orders ? `${base}/orders` : null;
  const tablesRoot = input.channels.table && access.tables ? `${base}/tables` : null;
  const handoffFor = (id: string | null, orderId: string | null) =>
    ordersRoot === null ? null : `${ordersRoot}${handoffSearch('', { handoff: true, orderId, branchId: id })}`;

  return {
    orders: ordersRoot === null ? null : join(ordersRoot, branchQuery(branchId)),
    pendingOrders: ordersRoot === null ? null : join(ordersRoot, 'status=PENDING', 'sort=oldest', branchQuery(branchId)),
    handoff: handoffFor(branchId, null),
    kitchen: access.kitchen ? `${base}/kitchen` : null,
    tables: tablesRoot === null ? null : join(tablesRoot, branchQuery(branchId)),
    qrSettings: access.settings && access.tables ? `${base}/settings/guest-qr` : null,
    tablesInBranch: (id) => (tablesRoot === null ? null : join(tablesRoot, branchQuery(id))),
    tableSession: (sessionId) => (tablesRoot === null ? null : `${tablesRoot}?session=${encodeURIComponent(sessionId)}`),
    orderRow: (order) =>
      ordersRoot === null
        ? null
        : order.status === 'READY'
          ? handoffFor(order.branch.id, order.id)
          : `${ordersRoot}?order=${encodeURIComponent(order.id)}`,
  };
}

/** The Dashboard's selected scope as a Branch id, only when it is one of the member's authorized Branches. */
export function authorizedScopeBranch(scope: string | null, branches: readonly { id: string }[]): string | null {
  return scope !== null && branches.some((branch) => branch.id === scope) ? scope : null;
}
