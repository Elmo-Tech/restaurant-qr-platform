import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
