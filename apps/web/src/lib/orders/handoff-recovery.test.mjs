import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/errors.ts';
import {
  ORDERS_ACTION_TIMEOUT_MS,
  ORDERS_READ_TIMEOUT_MS,
  UNKNOWN_OUTCOME_SETTLE_MS,
  applyReadToChecks,
  classifyOrderActionError,
  pruneOrderFeedback,
  resolveOrderCheck,
} from './handoff-recovery.ts';

// Phase 4.1: the pure rules behind Orders mutation recovery.
const apiError = (status, code, details) => new ApiError(status, { error: { code, message: code, details } });
const check = (overrides = {}) => ({
  orderId: 'order-1',
  branchId: 'branch-main',
  from: 'READY',
  to: 'SERVED',
  kind: 'unknown',
  afterRead: 3,
  recordedAt: 1_000_000,
  ...overrides,
});
const read = (overrides = {}) => ({ seq: 4, startedAt: 1_000_100, ...overrides });

test('timeouts are bounded and the unknown-outcome window outlasts the write timeout', () => {
  assert.equal(ORDERS_READ_TIMEOUT_MS, 10_000);
  assert.equal(ORDERS_ACTION_TIMEOUT_MS, 15_000);
  assert.ok(UNKNOWN_OUTCOME_SETTLE_MS > ORDERS_ACTION_TIMEOUT_MS);
});

test('both conflict codes are conflicts; only a missing answer is unknown', () => {
  // The Backend validates the transition BEFORE expectedStatus, so "already served" usually answers INVALID_TRANSITION.
  assert.equal(classifyOrderActionError(apiError(409, 'ORDER_STATUS_CHANGED', { currentStatus: 'SERVED' })), 'conflict');
  assert.equal(classifyOrderActionError(apiError(409, 'ORDER_INVALID_TRANSITION')), 'conflict');
  assert.equal(classifyOrderActionError(apiError(404, 'ORDER_NOT_FOUND')), 'conflict');
  assert.equal(classifyOrderActionError(apiError(401, 'UNAUTHENTICATED')), 'unauthenticated');
  assert.equal(classifyOrderActionError(apiError(403, 'PERMISSION_DENIED')), 'denied');
  assert.equal(classifyOrderActionError(apiError(422, 'VALIDATION_ERROR')), 'rejected');
  // Timeouts, aborts and network failures are not ApiErrors; 408 and 5xx say nothing about the write.
  assert.equal(classifyOrderActionError(new DOMException('timed out', 'TimeoutError')), 'unknown');
  assert.equal(classifyOrderActionError(new TypeError('Failed to fetch')), 'unknown');
  assert.equal(classifyOrderActionError(apiError(408, 'TIMEOUT')), 'unknown');
  assert.equal(classifyOrderActionError(apiError(503, 'SERVICE_UNAVAILABLE')), 'unknown');
  assert.equal(classifyOrderActionError(apiError(500, 'INTERNAL')), 'unknown');
});

test('a read that started before the failure can never answer a check', () => {
  for (const kind of ['conflict', 'unknown']) {
    assert.deepEqual(resolveOrderCheck(check({ kind }), 'SERVED', read({ seq: 3 })), { state: 'pending', unchanged: false });
    assert.deepEqual(resolveOrderCheck(check({ kind }), 'READY', read({ seq: 2 })), { state: 'pending', unchanged: false });
  }
});

test('unknown outcome: the target status confirms it, another status says it changed', () => {
  assert.deepEqual(resolveOrderCheck(check(), 'SERVED', read()), { state: 'resolved', outcome: 'applied' });
  assert.deepEqual(resolveOrderCheck(check({ from: 'READY', to: 'OUT_FOR_DELIVERY' }), 'SERVED', read()), {
    state: 'resolved',
    outcome: 'changedElsewhere',
  });
});

test('unknown outcome: an unchanged status early on is NOT proof the write never landed', () => {
  // Still READY right after a timeout: the request may still be applied, so the order stays blocked.
  const early = resolveOrderCheck(check(), 'READY', read({ startedAt: 1_000_000 + 1_000 }));
  assert.deepEqual(early, { state: 'pending', unchanged: true });
  const justBefore = resolveOrderCheck(check(), 'READY', read({ startedAt: 1_000_000 + UNKNOWN_OUTCOME_SETTLE_MS - 1 }));
  assert.deepEqual(justBefore, { state: 'pending', unchanged: true });
  // Only a read that STARTED after the settle window releases it, and even then as "unconfirmed", never "not applied".
  const late = resolveOrderCheck(check(), 'READY', read({ startedAt: 1_000_000 + UNKNOWN_OUTCOME_SETTLE_MS }));
  assert.deepEqual(late, { state: 'resolved', outcome: 'unconfirmed' });
});

test('conflict: the real status after the refusal is simply the latest state', () => {
  assert.deepEqual(resolveOrderCheck(check({ kind: 'conflict' }), 'SERVED', read()), { state: 'resolved', outcome: 'changedElsewhere' });
  assert.deepEqual(resolveOrderCheck(check({ kind: 'conflict' }), 'CANCELLED', read()), { state: 'resolved', outcome: 'changedElsewhere' });
  assert.deepEqual(resolveOrderCheck(check({ kind: 'conflict' }), 'READY', read()), { state: 'resolved', outcome: 'refreshed' });
});

test('an order missing from a read that covered it is gone', () => {
  assert.deepEqual(resolveOrderCheck(check(), null, read()), { state: 'resolved', outcome: 'gone' });
});

test('a read that did not cover the order leaves its check untouched (absence is no answer)', () => {
  const pending = { 'order-1': check() };
  const otherBranch = applyReadToChecks(pending, {
    seq: 9,
    startedAt: 2_000_000,
    statuses: new Map(),
    covers: (candidate) => candidate.branchId === 'branch-garden',
  });
  assert.deepEqual(otherBranch.pending, pending);
  assert.deepEqual(otherBranch.feedback, {});
  const covering = applyReadToChecks(pending, {
    seq: 9,
    startedAt: 2_000_000,
    statuses: new Map(),
    covers: (candidate) => candidate.branchId === 'branch-main',
  });
  assert.deepEqual(covering.pending, {});
  assert.deepEqual(covering.feedback['order-1'], { kind: 'gone', status: 'READY' });
});

test('a detail read answers only its own order', () => {
  const pending = { 'order-1': check(), 'order-2': check({ orderId: 'order-2' }) };
  const update = applyReadToChecks(pending, {
    seq: 5,
    startedAt: 1_000_200,
    statuses: new Map([['order-1', 'SERVED']]),
    covers: (candidate) => candidate.orderId === 'order-1',
  });
  assert.deepEqual(Object.keys(update.pending), ['order-2']);
  assert.deepEqual(update.feedback['order-1'], { kind: 'applied', status: 'SERVED' });
});

test('feedback per outcome: waiting stays visible, the conflict is explained, nothing stale is left behind', () => {
  const read = (statuses, startedAt = 1_000_100) => ({
    seq: 4,
    startedAt,
    statuses: new Map(Object.entries(statuses)),
    covers: () => true,
  });
  const waiting = applyReadToChecks({ 'order-1': check() }, read({ 'order-1': 'READY' }));
  assert.equal(waiting.pending['order-1'].kind, 'unknown');
  assert.equal(waiting.feedback['order-1'].kind, 'stillSame');
  const conflict = applyReadToChecks({ 'order-1': check({ kind: 'conflict' }) }, read({ 'order-1': 'SERVED' }));
  assert.deepEqual(conflict.pending, {});
  assert.equal(conflict.feedback['order-1'].kind, 'conflictResolved');
  const refreshed = applyReadToChecks({ 'order-1': check({ kind: 'conflict' }) }, read({ 'order-1': 'READY' }));
  assert.deepEqual(refreshed.clear, ['order-1']);
  const unconfirmed = applyReadToChecks({ 'order-1': check() }, read({ 'order-1': 'READY' }, 1_000_000 + UNKNOWN_OUTCOME_SETTLE_MS));
  assert.equal(unconfirmed.feedback['order-1'].kind, 'unconfirmed');
  assert.deepEqual(unconfirmed.pending, {});
});

test('notices about a state that no longer exists are dropped, unless a check is still pending', () => {
  const feedback = {
    'order-1': { kind: 'applied', status: 'SERVED' },
    'order-2': { kind: 'checking', status: 'READY' },
    'order-3': { kind: 'gone', status: 'READY' },
    'order-4': { kind: 'failed', status: 'READY', message: 'No' },
  };
  const statuses = new Map([
    ['order-1', 'SERVED'], // same status: kept
    ['order-2', 'SERVED'], // moved on, but its check is still pending: kept
    ['order-4', 'OUT_FOR_DELIVERY'], // moved on: dropped
  ]);
  const kept = pruneOrderFeedback(feedback, statuses, new Set(['order-2']));
  assert.deepEqual(Object.keys(kept).sort(), ['order-1', 'order-2', 'order-3']);
});
