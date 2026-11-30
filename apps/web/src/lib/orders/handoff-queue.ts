import type { OrderListItem, OrderStatus } from './types';

/**
 * Phase 4.2: the Handoff queue is two status groups, in this order: orders the
 * kitchen finished (READY) come first, orders already out with a driver
 * (OUT_FOR_DELIVERY) are a separate group below. Purely client-side grouping of
 * the Orders already loaded -- no backend concept.
 */
export const HANDOFF_STATUSES = ['READY', 'OUT_FOR_DELIVERY'] as const;
export type HandoffStatus = (typeof HANDOFF_STATUSES)[number];

export interface HandoffGroup {
  status: HandoffStatus;
  orders: OrderListItem[];
}

export interface HandoffQueue {
  /** Always both groups, READY first; a group may be empty. */
  groups: readonly [HandoffGroup, HandoffGroup];
  readyCount: number;
  outForDeliveryCount: number;
  total: number;
}

/** `null` for a timestamp that cannot be parsed: such an order sorts after every dated one instead of pretending to be oldest. */
function createdAtMs(order: OrderListItem): number | null {
  const ms = Date.parse(order.createdAt);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * `createdAt` ascending (the order that was placed first comes first), then the
 * Order id -- a total order, so the queue never reshuffles between polls.
 * `createdAt` is when the order was PLACED. It says nothing about when it became
 * READY, so it is used for ordering only and never to judge lateness.
 */
export function compareHandoffOrders(a: OrderListItem, b: OrderListItem): number {
  const left = createdAtMs(a);
  const right = createdAtMs(b);
  if (left !== right) {
    if (left === null) return 1;
    if (right === null) return -1;
    return left - right;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function isHandoffStatus(status: OrderStatus): status is HandoffStatus {
  return (HANDOFF_STATUSES as readonly OrderStatus[]).includes(status);
}

export function buildHandoffQueue(orders: readonly OrderListItem[]): HandoffQueue {
  const sorted = orders.filter((order) => isHandoffStatus(order.status)).sort(compareHandoffOrders);
  const ready = sorted.filter((order) => order.status === 'READY');
  const outForDelivery = sorted.filter((order) => order.status === 'OUT_FOR_DELIVERY');
  return {
    groups: [
      { status: 'READY', orders: ready },
      { status: 'OUT_FOR_DELIVERY', orders: outForDelivery },
    ],
    readyCount: ready.length,
    outForDeliveryCount: outForDelivery.length,
    total: ready.length + outForDelivery.length,
  };
}
