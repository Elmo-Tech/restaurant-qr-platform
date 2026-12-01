import * as ordersApi from '../orders/api';
import * as sessionsApi from '../table-sessions/api';
import * as qrApi from '../qr/api';
import * as dashboardApi from './api';
import type { DashboardQuery } from './api';

/** Reuse each Staff read contract while bounding the dashboard's waits. */
export function readOrders(restaurantId: string, branchId: string | undefined, signal: AbortSignal) {
  return ordersApi.listOrders(restaurantId, { branchId }, { signal });
}

export function readBoard(restaurantId: string, branchId: string | undefined, signal: AbortSignal) {
  return sessionsApi.getBoard(restaurantId, branchId, { signal });
}

export function readMetrics(restaurantId: string, query: DashboardQuery, signal: AbortSignal) {
  return dashboardApi.getDashboardMetrics(restaurantId, query, { signal });
}

export function readQr(restaurantId: string, signal: AbortSignal) {
  return qrApi.getGenericQr(restaurantId, { signal });
}
