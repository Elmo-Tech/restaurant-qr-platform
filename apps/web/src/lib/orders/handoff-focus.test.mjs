import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCUS_SETTLE_MS,
  NO_GUARD,
  acknowledgeGuard,
  actionHold,
  focusNeighbours,
  guardForStatusChange,
  handoffSequenceIds,
  releaseSettled,
  settlingGuard,
} from './handoff-focus.ts';
import { buildHandoffQueue } from './handoff-queue.ts';

// Phase 4.3: the pure rules of One-task Focus.
const order = (id, status, createdAt) => ({
  id, status, createdAt, type: 'DINE_IN', branch: { id: 'b', name: 'Main' }, table: null, customer: null,
  deliveryZoneName: null, currencyCode: 'EGP', totalAmount: '1.00', itemCount: 1,
});

test('the sequence is the queue: READY oldest-first, then OUT_FOR_DELIVERY oldest-first', () => {
  const queue = buildHandoffQueue([
    order('o2', 'OUT_FOR_DELIVERY', '2026-01-01T09:00:00Z'),
    order('r2', 'READY', '2026-01-01T10:00:00Z'),
    order('r1', 'READY', '2026-01-01T08:00:00Z'),
    order('p', 'PENDING', '2026-01-01T07:00:00Z'),
    order('o1', 'OUT_FOR_DELIVERY', '2026-01-01T08:30:00Z'),
  ]);
  assert.deepEqual(handoffSequenceIds(queue), ['r1', 'r2', 'o1', 'o2']);
});

test('a focused order that is in the queue has 1-based position, total and real neighbours; ends have none', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(focusNeighbours([], 'a', ids), { position: 1, total: 3, previousId: null, nextId: 'b', sequence: ids });
  assert.deepEqual(focusNeighbours([], 'b', ids), { position: 2, total: 3, previousId: 'a', nextId: 'c', sequence: ids });
  assert.deepEqual(focusNeighbours([], 'c', ids), { position: 3, total: 3, previousId: 'b', nextId: null, sequence: ids });
});

test('identity is the id: a poll that inserts or reorders other orders moves the position, never the focus', () => {
  const before = focusNeighbours([], 'b', ['a', 'b', 'c']);
  const after = focusNeighbours(before.sequence, 'b', ['x', 'a', 'b', 'c']);
  assert.equal(after.position, 3);
  assert.equal(after.previousId, 'a');
  assert.equal(after.nextId, 'c');
});

test('once the focused order has left the queue it has no position; Next / Previous come from where it stood', () => {
  const last = ['a', 'b', 'c', 'd'];
  assert.deepEqual(focusNeighbours(last, 'b', ['a', 'c', 'd']), { position: null, total: 3, previousId: 'a', nextId: 'c', sequence: last });
  // The neighbour on one side is gone as well: skip to the closest one that is still there.
  assert.deepEqual(focusNeighbours(last, 'b', ['a', 'd']), { position: null, total: 2, previousId: 'a', nextId: 'd', sequence: last });
  assert.equal(focusNeighbours(last, 'd', ['a', 'b']).nextId, null);
  assert.equal(focusNeighbours(last, 'a', ['b', 'c']).previousId, null);
  // Empty queue.
  assert.deepEqual(focusNeighbours(last, 'b', []), { position: null, total: 0, previousId: null, nextId: null, sequence: last });
});

test('an order that never was in the queue (a deep link) offers the first queue order as Next', () => {
  assert.deepEqual(focusNeighbours([], 'zzz', ['a', 'b']), { position: null, total: 2, previousId: null, nextId: 'a', sequence: [] });
});

test('the person\'s own change only pauses; someone else\'s is explained and, if an action remains, held for Continue', () => {
  const own = guardForStatusChange({ orderId: 'a', own: true, hasAction: true, generation: 1, now: 1000 });
  assert.deepEqual(own, { guard: { kind: 'settling', orderId: 'a', until: 1000 + FOCUS_SETTLE_MS }, notice: false });
  const other = guardForStatusChange({ orderId: 'a', own: false, hasAction: true, generation: 2, now: 1000 });
  assert.deepEqual(other, { guard: { kind: 'confirm', orderId: 'a', generation: 2 }, notice: true });
  // Nothing to protect (finished order, or a read-only person): still explained, nothing held.
  assert.deepEqual(guardForStatusChange({ orderId: 'a', own: false, hasAction: false, generation: 3, now: 1000 }), { guard: NO_GUARD, notice: true });
});

test('a tap is refused while a pause or a confirmation is active and allowed after', () => {
  const settling = settlingGuard('a', 1000);
  assert.equal(actionHold(settling, 'a', 1000), 'settling');
  assert.equal(actionHold(settling, 'a', 1000 + FOCUS_SETTLE_MS - 1), 'settling');
  assert.equal(actionHold(settling, 'a', 1000 + FOCUS_SETTLE_MS), null);
  // A pause belongs to the moment, not to one order: a tap meant for the previous order cannot reach the next one.
  assert.equal(actionHold(settling, 'b', 1000), 'settling');
  const confirm = { kind: 'confirm', orderId: 'a', generation: 4 };
  assert.equal(actionHold(confirm, 'a', 9_999_999), 'confirm');
  assert.equal(actionHold(confirm, 'b', 0), null); // another order is not held by a's confirmation
  assert.equal(actionHold(NO_GUARD, 'a', 0), null);
});

test('Continue releases only the confirmation that was shown; a settled pause releases itself', () => {
  const confirm = { kind: 'confirm', orderId: 'a', generation: 4 };
  assert.deepEqual(acknowledgeGuard(confirm, { orderId: 'a', generation: 4 }), NO_GUARD);
  assert.equal(acknowledgeGuard(confirm, { orderId: 'a', generation: 3 }), confirm); // an older screen's Continue
  assert.equal(acknowledgeGuard(confirm, { orderId: 'b', generation: 4 }), confirm);
  const settling = settlingGuard('a', 0);
  assert.equal(releaseSettled(settling, FOCUS_SETTLE_MS - 1), settling);
  assert.deepEqual(releaseSettled(settling, FOCUS_SETTLE_MS), NO_GUARD);
  assert.equal(releaseSettled(confirm, 1e12), confirm);
});
