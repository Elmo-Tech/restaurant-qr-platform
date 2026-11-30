import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDOFF_STATUSES, buildHandoffQueue, compareHandoffOrders } from './handoff-queue.ts';

// Phase 4.2: the pure ordering / grouping / counting rules of the Handoff queue.
const order = (id, status, createdAt, extra = {}) => ({
  id,
  status,
  createdAt,
  type: 'DINE_IN',
  branch: { id: 'b1', name: 'Main' },
  table: { id: 't1', tableNumber: '1' },
  customer: null,
  deliveryZoneName: null,
  currencyCode: 'EGP',
  totalAmount: '10.00',
  itemCount: 1,
  ...extra,
});

test('READY is the first group and OUT_FOR_DELIVERY a separate second group; nothing else is a handoff status', () => {
  assert.deepEqual([...HANDOFF_STATUSES], ['READY', 'OUT_FOR_DELIVERY']);
  const queue = buildHandoffQueue([
    order('a', 'OUT_FOR_DELIVERY', '2026-01-01T10:00:00Z', { type: 'DELIVERY' }),
    order('b', 'READY', '2026-01-01T11:00:00Z'),
    order('c', 'PENDING', '2026-01-01T09:00:00Z'),
    order('d', 'PREPARING', '2026-01-01T09:00:00Z'),
    order('e', 'SERVED', '2026-01-01T08:00:00Z'),
    order('f', 'CANCELLED', '2026-01-01T08:00:00Z'),
  ]);
  assert.deepEqual(queue.groups.map((group) => group.status), ['READY', 'OUT_FOR_DELIVERY']);
  assert.deepEqual(queue.groups[0].orders.map((o) => o.id), ['b']);
  assert.deepEqual(queue.groups[1].orders.map((o) => o.id), ['a']);
});

test('counts are exactly the grouped orders, and an empty list still yields both (empty) groups', () => {
  const queue = buildHandoffQueue([
    order('a', 'READY', '2026-01-01T10:00:00Z'),
    order('b', 'READY', '2026-01-01T10:01:00Z'),
    order('c', 'OUT_FOR_DELIVERY', '2026-01-01T10:02:00Z', { type: 'DELIVERY' }),
    order('d', 'PENDING', '2026-01-01T10:03:00Z'),
  ]);
  assert.equal(queue.readyCount, 2);
  assert.equal(queue.outForDeliveryCount, 1);
  assert.equal(queue.total, 3);
  const empty = buildHandoffQueue([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.groups.length, 2);
  assert.deepEqual(empty.groups.map((group) => group.orders.length), [0, 0]);
});

test('each group is createdAt ascending, with the order id as the stable tie-breaker', () => {
  const queue = buildHandoffQueue([
    order('z-late', 'READY', '2026-01-01T12:00:00Z'),
    order('b-tie', 'READY', '2026-01-01T10:00:00Z'),
    order('a-tie', 'READY', '2026-01-01T10:00:00Z'),
    order('m-early', 'READY', '2026-01-01T09:00:00Z'),
    order('y', 'OUT_FOR_DELIVERY', '2026-01-01T09:30:00Z', { type: 'DELIVERY' }),
    order('x', 'OUT_FOR_DELIVERY', '2026-01-01T09:00:00Z', { type: 'DELIVERY' }),
  ]);
  assert.deepEqual(queue.groups[0].orders.map((o) => o.id), ['m-early', 'a-tie', 'b-tie', 'z-late']);
  assert.deepEqual(queue.groups[1].orders.map((o) => o.id), ['x', 'y']);
});

test('the order is independent of the input order (no reshuffle between polls) and the input is not mutated', () => {
  const input = [
    order('c', 'READY', '2026-01-01T10:00:00Z'),
    order('a', 'READY', '2026-01-01T10:00:00Z'),
    order('b', 'READY', '2026-01-01T09:00:00Z'),
  ];
  const snapshot = input.map((o) => o.id);
  const forward = buildHandoffQueue(input).groups[0].orders.map((o) => o.id);
  const backward = buildHandoffQueue([...input].reverse()).groups[0].orders.map((o) => o.id);
  assert.deepEqual(forward, ['b', 'a', 'c']);
  assert.deepEqual(backward, forward);
  assert.deepEqual(input.map((o) => o.id), snapshot);
});

test('an unparsable createdAt sorts after every dated order instead of posing as the oldest', () => {
  const sorted = [
    order('broken', 'READY', 'not-a-date'),
    order('dated', 'READY', '2026-01-01T10:00:00Z'),
  ].sort(compareHandoffOrders);
  assert.deepEqual(sorted.map((o) => o.id), ['dated', 'broken']);
});

test('the queue module derives no lateness: it exposes no threshold, no overdue flag and no ready-since', () => {
  const queue = buildHandoffQueue([order('a', 'READY', '2000-01-01T00:00:00Z')]);
  assert.deepEqual(Object.keys(queue).sort(), ['groups', 'outForDeliveryCount', 'readyCount', 'total']);
  assert.deepEqual(Object.keys(queue.groups[0]).sort(), ['orders', 'status']);
});
