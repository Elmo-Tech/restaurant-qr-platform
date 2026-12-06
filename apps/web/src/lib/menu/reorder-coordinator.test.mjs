import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrder,
  categoryReorderScope,
  classifyReorderFailure,
  createReorderCoordinator,
  menuReorderScope,
} from './reorder-coordinator.ts';
import { ApiError } from '../api/errors.ts';

test('one write per scope at a time: the second begin is refused while the first runs', () => {
  const coordinator = createReorderCoordinator();
  const scope = menuReorderScope('menu-1');

  const first = coordinator.begin(scope);
  assert.ok(first, 'the first write starts');
  assert.equal(coordinator.begin(scope), null, 'the second write of the same scope is refused');
  assert.equal(coordinator.isBusy(scope), true);
  assert.equal(coordinator.isAnyBusy(), true);

  assert.equal(coordinator.finish(first), true, 'finishing the write releases the lock');
  assert.equal(coordinator.isBusy(scope), false);
  assert.equal(coordinator.isAnyBusy(), false);

  const second = coordinator.begin(scope);
  assert.ok(second, 'a new write can start after the previous one finished');
  assert.notEqual(second.id, first.id);
});

test('the lock is synchronous: two moves in the same tick cannot both start a write', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  const first = coordinator.begin(scope);
  const second = coordinator.begin(scope);
  assert.ok(first);
  assert.equal(second, null);
});

test('two scopes are independent: a Menu\'s Categories and a Category\'s Products never block each other', () => {
  const coordinator = createReorderCoordinator();
  const categories = coordinator.begin(menuReorderScope('menu-1'));
  const products = coordinator.begin(categoryReorderScope('category-1'));
  assert.ok(categories);
  assert.ok(products, 'the Product order is not blocked by the Category order');
  assert.equal(coordinator.isBusy(menuReorderScope('menu-1')), true);
  assert.equal(coordinator.isBusy(categoryReorderScope('category-1')), true);
  assert.equal(coordinator.isBusy(categoryReorderScope('category-2')), false);
});

test('a move made while a write runs is queued, and the newest queued order wins', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  const write = coordinator.begin(scope);
  assert.ok(write);

  coordinator.enqueue(scope, ['a', 'b', 'c']);
  coordinator.enqueue(scope, ['b', 'a', 'c']);
  assert.deepEqual(coordinator.queued(scope), ['b', 'a', 'c']);

  assert.deepEqual(coordinator.takeQueued(scope), ['b', 'a', 'c']);
  assert.equal(coordinator.queued(scope), null, 'the queue is empty once it was taken');
  assert.equal(coordinator.takeQueued(scope), null);
});

test('a queued order can be dropped: a failed write must not send a stale order afterwards', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  coordinator.begin(scope);
  coordinator.enqueue(scope, ['a', 'b']);
  coordinator.dropQueued(scope);
  assert.equal(coordinator.queued(scope), null);
});

test('a write that lost its scope is not applied, and its lock is held until it settles', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  const write = coordinator.begin(scope);
  assert.ok(write);
  assert.equal(coordinator.isCurrent(write), true);

  // The User navigated to another Category while the write was running.
  coordinator.markStale(write);
  assert.equal(coordinator.isCurrent(write), false, 'the late answer must not be applied');
  assert.equal(coordinator.isBusy(scope), true, 'the running request still holds the lock');
  assert.equal(coordinator.begin(scope), null, 'no second write overlaps the running one');

  assert.equal(coordinator.finish(write), true);
  assert.equal(coordinator.isBusy(scope), false);
});

test('a write of a scope that was abandoned stays unapplied even after a newer write took over', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  const first = coordinator.begin(scope);
  assert.ok(first);
  coordinator.markStale(first);
  coordinator.finish(first);

  const second = coordinator.begin(scope);
  assert.ok(second);
  assert.equal(coordinator.isCurrent(first), false, 'the abandoned write stays unapplied');
  assert.equal(coordinator.isCurrent(second), true);
});

test('a failure is classified by its stable Backend code', () => {
  assert.equal(classifyReorderFailure(new ApiError(409, { error: { code: 'ORDER_MISMATCH', message: 'x' } })), 'order-mismatch');
  assert.equal(classifyReorderFailure(new ApiError(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } })), 'unauthenticated');
  assert.equal(classifyReorderFailure(new ApiError(500, { error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } })), 'failed');
  assert.equal(classifyReorderFailure(new Error('network down')), 'failed');
  assert.equal(classifyReorderFailure('not an error'), 'failed');
});

test('the scope keys of the two lists never collide', () => {
  assert.notEqual(menuReorderScope('x'), categoryReorderScope('x'));
  assert.equal(menuReorderScope('x'), 'menu:x');
  assert.equal(categoryReorderScope('x'), 'category:x');
});

test('a failed write keeps the scope locked until its authoritative recovery succeeds', () => {
  const coordinator = createReorderCoordinator();
  const scope = categoryReorderScope('category-1');
  const other = categoryReorderScope('category-2');

  const write = coordinator.begin(scope);
  assert.ok(write);
  assert.equal(coordinator.startRecovery(scope), false, 'a write that is still running cannot be recovered yet');
  coordinator.finish(write);
  assert.equal(coordinator.startRecovery(scope), true);

  // The write is over, but the list on screen is still a guess: nothing may be built on it.
  assert.equal(coordinator.isBusy(scope), false);
  assert.equal(coordinator.isLocked(scope), true);
  assert.equal(coordinator.recoveryOf(scope), 'reading');
  assert.equal(coordinator.begin(scope), null, 'no new write while the recovery is running');
  assert.equal(coordinator.isAnyBusy(), true);

  // An unrelated scope is untouched.
  assert.equal(coordinator.isLocked(other), false);
  const unrelated = coordinator.begin(other);
  assert.ok(unrelated, 'an unrelated scope can still write');
  coordinator.finish(unrelated);

  coordinator.endRecovery(scope);
  assert.equal(coordinator.isLocked(scope), false);
  assert.equal(coordinator.recoveryOf(scope), null);
  assert.ok(coordinator.begin(scope), 'the scope writes again once the authoritative read succeeded');
});

test('a recovery whose read failed stays locked until a retry of the READ succeeds', () => {
  const coordinator = createReorderCoordinator();
  const scope = menuReorderScope('menu-1');
  const write = coordinator.begin(scope);
  coordinator.finish(write);
  coordinator.startRecovery(scope);

  coordinator.failRecovery(scope);
  assert.equal(coordinator.recoveryOf(scope), 'failed');
  assert.equal(coordinator.isLocked(scope), true, 'a failed recovery does not release the lock');
  assert.equal(coordinator.begin(scope), null);

  assert.equal(coordinator.retryRecovery(scope), true);
  assert.equal(coordinator.recoveryOf(scope), 'reading');
  assert.equal(coordinator.retryRecovery(scope), false, 'only a failed recovery can be retried');

  coordinator.failRecovery(scope);
  coordinator.retryRecovery(scope);
  coordinator.endRecovery(scope);
  assert.equal(coordinator.isLocked(scope), false);
});

test('applyOrder lays an optimistic order over an authoritative list without changing it', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const before = [...items];

  assert.deepEqual(applyOrder(items, ['b', 'a', 'c', 'd']).map((item) => item.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(items, before, 'the authoritative list is never mutated');

  assert.deepEqual(applyOrder(items, null).map((item) => item.id), ['a', 'b', 'c', 'd'], 'no optimistic order, no change');
  assert.deepEqual(applyOrder(items, ['c', 'a']).map((item) => item.id), ['c', 'a', 'b', 'd'], 'rows the order does not name keep their place after it');
  assert.deepEqual(applyOrder(items, ['x', 'd', 'd', 'a']).map((item) => item.id), ['d', 'a', 'b', 'c'], 'unknown and repeated ids are ignored');
});
