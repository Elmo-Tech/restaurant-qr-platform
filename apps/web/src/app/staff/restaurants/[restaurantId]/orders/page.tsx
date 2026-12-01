import { redirect } from 'next/navigation';
import { getAuthSessionState } from '../../../../../lib/auth/session';
import { getStaffI18n } from '../../../../../lib/i18n/server';
import { canViewOrders } from '../../../../../lib/orders/capabilities';
import { receivesDashboardOrders } from '../../../../../lib/entitlements/access';
import { Alert } from '../../../../../components/ui/Alert';
import { OrdersWorkspace, type OrdersInitialFilters } from './OrdersWorkspace';
import { ACTIVE_STATUSES, COMPLETED_STATUSES } from '../../../../../lib/orders/order-views';
import type { OrderStatus } from '../../../../../lib/orders/types';
import { resolveAssetUrl } from '../../../../../lib/media/asset-url';
import { parseHandoffUrl } from '../../../../../lib/orders/handoff-url';
import { readBranchParam } from '../../../../../lib/staff/branch-scope-url';

interface OrdersPageProps {
  params: Promise<{ restaurantId: string }>;
  /** `?order=` opens that Order's detail (Dashboard deep link). */
  searchParams: Promise<{
    order?: string | string[];
    /** `?view=handoff` opens the Handoff mode (Phase 4.2). */
    view?: string | string[];
    status?: string | string[];
    sort?: string | string[];
    /** `?branch=<id>` selects the initial Branch filter (Dashboard D2); validated against the Membership below. */
    branch?: string | string[];
  }>;
}

const single = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/**
 * Deep-link filters (`?status=PENDING&sort=oldest`). No `sort` means the
 * view's own default (Active: priority; Completed/All: newest).
 * every value is checked against its allow-list here, so a hand-edited URL
 * can only ever fall back to the default view, never put the workspace in an
 * impossible state.
 */
function parseInitialFilters(raw: Awaited<OrdersPageProps['searchParams']>): OrdersInitialFilters {
  const filters: OrdersInitialFilters = {};
  const status = single(raw.status);
  if (status !== null) {
    if ((ACTIVE_STATUSES as readonly string[]).includes(status)) {
      filters.status = status as OrderStatus;
      filters.view = 'active';
    } else if ((COMPLETED_STATUSES as readonly string[]).includes(status)) {
      filters.status = status as OrderStatus;
      filters.view = 'completed';
    }
  }
  const sort = single(raw.sort);
  if (sort === 'newest' || sort === 'oldest' || sort === 'priority') filters.sort = sort;
  return filters;
}

/**
 * FT-5: `/staff/restaurants/[restaurantId]/orders`. Mirrors
 * `TablesPage`/`MenuManagementPage`'s exact session/Membership/operational-
 * status/capability checks. `membership.branches` and `permissions` (both
 * already returned by `/auth/me`) are passed straight through -- there is
 * no separate Branch List fetch, and the per-transition action buttons
 * `OrdersWorkspace` shows are derived from `permissions` client-side purely
 * for UX (Section 25/26), never as the actual authorization boundary.
 */
export default async function OrdersPage({ params, searchParams }: OrdersPageProps) {
  const { restaurantId } = await params;
  const rawSearch = await searchParams;
  // Phase 4.2: in Handoff mode (`?view=handoff`) the workspace itself validates and opens `?order=` from the URL,
  // so the generic deep-link prop stays empty there; every other view keeps the Dashboard deep link as before.
  const asList = (value: string | string[] | undefined): string[] =>
    value === undefined ? [] : Array.isArray(value) ? value : [value];
  const handoffUrl = parseHandoffUrl(asList(rawSearch.view), asList(rawSearch.order));
  const initialOrderId = handoffUrl.handoff ? null : single(rawSearch.order);
  const initialFilters = parseInitialFilters(rawSearch);
  const { t } = await getStaffI18n();
  const sessionState = await getAuthSessionState();

  if (sessionState.status === 'unauthenticated') {
    redirect('/login');
  }

  if (sessionState.status === 'error') {
    return <Alert variant="error">{sessionState.message}</Alert>;
  }

  const membership = sessionState.context.memberships.find(
    (candidate) => candidate.restaurant.id === restaurantId,
  );

  if (!membership) {
    return <Alert variant="error">{t('guard.restaurantNotFound')}</Alert>;
  }

  if (membership.restaurant.status !== 'ACTIVE') {
    return (
      <Alert variant="error">
        {t('guard.notOperational', {
          state: t(
            membership.restaurant.status === 'SUSPENDED' ? 'guard.state.suspended' : 'guard.state.inactive',
          ),
        })}
      </Alert>
    );
  }

  if (!receivesDashboardOrders(membership)) {
    return <Alert variant="info">{t('features.page.orders')}</Alert>;
  }

  if (!canViewOrders(membership)) {
    return (
      <Alert variant="error">{t('guard.noPermission.orders')}</Alert>
    );
  }

  // Entry Branch of the normal views: only a Branch of this Membership, otherwise all of its Branches.
  initialFilters.branchId = readBranchParam(rawSearch.branch, membership.branches);

  return (
    <OrdersWorkspace
      restaurantId={restaurantId}
      branches={membership.branches}
      permissions={membership.permissions}
      restaurantLogoUrl={resolveAssetUrl(membership.restaurant.logoAssetPath)}
      initialOrderId={initialOrderId}
      initialFilters={initialFilters}
    />
  );
}
