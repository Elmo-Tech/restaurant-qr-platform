import { apiFetch } from '../api/client';
import type { OrderDetail, OrderListItem, OrderStatus } from './types';

/**
 * Thin Staff Order request layer (FT-5), mirroring `lib/menu/api.ts`'s/
 * `lib/tables/api.ts`'s exact pattern: each function calls the one
 * documented Backend route exactly, using the existing `apiFetch`
 * transport -- no generic repository-wide SDK.
 */
function restaurantPath(restaurantId: string): string {
  return `/restaurants/${restaurantId}`;
}

export interface ListOrdersFilters {
  branchId?: string;
  status?: OrderStatus;
}

export async function listOrders(
  restaurantId: string,
  filters: ListOrdersFilters = {},
  /** Optional: lets a caller bound the wait for a read. */
  options: { signal?: AbortSignal } = {},
): Promise<OrderListItem[]> {
  const query = new URLSearchParams();
  if (filters.branchId) query.set('branchId', filters.branchId);
  if (filters.status) query.set('status', filters.status);
  const queryString = query.size > 0 ? `?${query.toString()}` : '';

  const body = await apiFetch<{ data: OrderListItem[] }>(
    `${restaurantPath(restaurantId)}/orders${queryString}`,
    { signal: options.signal },
  );
  return body.data;
}

export async function getOrderDetail(
  restaurantId: string,
  orderId: string,
  /** Optional: lets a caller bound the wait for a read. */
  options: { signal?: AbortSignal } = {},
): Promise<OrderDetail> {
  const body = await apiFetch<{ data: OrderDetail }>(
    `${restaurantPath(restaurantId)}/orders/${orderId}`,
    { signal: options.signal },
  );
  return body.data;
}

export async function updateOrderStatus(
  restaurantId: string,
  orderId: string,
  input: { expectedStatus: OrderStatus; status: OrderStatus },
  /** Optional: lets a caller bound the wait (an aborted request has an unknown outcome). */
  options: { signal?: AbortSignal } = {},
): Promise<OrderDetail> {
  const body = await apiFetch<{ data: OrderDetail }>(
    `${restaurantPath(restaurantId)}/orders/${orderId}/status`,
    { method: 'PATCH', body: input, signal: options.signal },
  );
  return body.data;
}
