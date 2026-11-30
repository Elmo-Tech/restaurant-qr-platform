import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handoffSearch,
  isValidOrderId,
  parseHandoffSearchParams,
  parseHandoffUrl,
  resolveHandoffBranch,
} from './handoff-url.ts';

// Phase 4.2: `?view=handoff&order=` validation and URL building.
test('only exactly one `view=handoff` enters Handoff mode', () => {
  assert.equal(parseHandoffUrl(['handoff'], []).handoff, true);
  for (const view of [[], ['active'], ['Handoff'], ['HANDOFF'], [' handoff'], [''], ['handoff', 'handoff'], ['handoff', 'active']]) {
    assert.deepEqual(parseHandoffUrl(view, ['abc']), { handoff: false, orderId: null, invalidOrder: false, branchId: null }, JSON.stringify(view));
  }
});

test('a valid order id is accepted in Handoff mode, UUIDs included', () => {
  assert.deepEqual(parseHandoffUrl(['handoff'], ['0b8f3c1e-52a4-4f0e-9d7a-3c1f2b8a9e10']), {
    handoff: true,
    orderId: '0b8f3c1e-52a4-4f0e-9d7a-3c1f2b8a9e10',
    invalidOrder: false,
    branchId: null,
  });
  assert.equal(parseHandoffUrl(['handoff'], ['order-ready-1']).orderId, 'order-ready-1');
});

test('an empty `order=` is simply no order; a missing one too', () => {
  assert.deepEqual(parseHandoffUrl(['handoff'], ['']), { handoff: true, orderId: null, invalidOrder: false, branchId: null });
  assert.deepEqual(parseHandoffUrl(['handoff'], []), { handoff: true, orderId: null, invalidOrder: false, branchId: null });
});

test('a malformed, oversized or repeated order id opens nothing and is reported as invalid', () => {
  for (const bad of ['../secrets', 'a/b', 'a b', 'a?x=1', 'a%2Fb', '<script>', 'x'.repeat(65), 'é', 'a.b', '#', '..']) {
    assert.deepEqual(parseHandoffUrl(['handoff'], [bad]), { handoff: true, orderId: null, invalidOrder: true, branchId: null }, bad);
    assert.equal(isValidOrderId(bad), false, bad);
  }
  assert.deepEqual(parseHandoffUrl(['handoff'], ['one', 'two']), { handoff: true, orderId: null, invalidOrder: true, branchId: null });
  assert.equal(isValidOrderId('x'.repeat(64)), true);
});

test('an order id outside Handoff mode is never reported by this parser (the existing Orders deep link is untouched)', () => {
  assert.deepEqual(parseHandoffUrl([], ['order-1']), { handoff: false, orderId: null, invalidOrder: false, branchId: null });
});

test('the URLSearchParams form sees repeated keys', () => {
  assert.equal(parseHandoffSearchParams(new URLSearchParams('view=handoff&order=abc')).orderId, 'abc');
  assert.equal(parseHandoffSearchParams(new URLSearchParams('view=handoff&view=handoff')).handoff, false);
  assert.equal(parseHandoffSearchParams(new URLSearchParams('view=handoff&order=a&order=b')).invalidOrder, true);
});

test('handoffSearch sets or drops view/order and keeps unrelated parameters', () => {
  assert.equal(handoffSearch('', { handoff: true, orderId: null }), '?view=handoff');
  assert.equal(handoffSearch('', { handoff: true, orderId: 'abc' }), '?view=handoff&order=abc');
  assert.equal(handoffSearch('?view=handoff&order=abc', { handoff: true, orderId: null }), '?view=handoff');
  assert.equal(handoffSearch('?view=handoff&order=abc', { handoff: false, orderId: null }), '');
  assert.equal(handoffSearch('?status=PENDING&sort=oldest', { handoff: true, orderId: 'x' }), '?status=PENDING&sort=oldest&view=handoff&order=x');
  assert.equal(handoffSearch('?status=PENDING&view=handoff', { handoff: false, orderId: null }), '?status=PENDING');
});

test('the Branch scope is a validated `branch` parameter: one syntactically valid value, otherwise all branches', () => {
  assert.equal(parseHandoffUrl(['handoff'], [], ['branch-a']).branchId, 'branch-a');
  assert.equal(parseHandoffUrl(['handoff'], ['o1'], ['3333-aaaa']).branchId, '3333-aaaa');
  for (const bad of [['a/b'], ['../x'], ['x'.repeat(65)], ['a', 'b'], ['<b>']]) {
    assert.equal(parseHandoffUrl(['handoff'], [], bad).branchId, null, JSON.stringify(bad));
  }
  assert.equal(parseHandoffUrl(['handoff'], [], ['']).branchId, null);
  // An invalid Branch never invalidates a valid order, and outside Handoff mode `branch` means nothing.
  assert.deepEqual(parseHandoffUrl(['handoff'], ['o1'], ['a/b']), { handoff: true, orderId: 'o1', invalidOrder: false, branchId: null });
  assert.equal(parseHandoffUrl([], [], ['branch-a']).branchId, null);
  assert.equal(parseHandoffSearchParams(new URLSearchParams('view=handoff&branch=b1&order=o1')).branchId, 'b1');
  assert.equal(parseHandoffSearchParams(new URLSearchParams('view=handoff&branch=b1&branch=b2')).branchId, null);
});

test('only a Branch of this Membership can become the scope', () => {
  const mine = [{ id: 'b1' }, { id: 'b2' }];
  assert.equal(resolveHandoffBranch('b2', mine), 'b2');
  assert.equal(resolveHandoffBranch('foreign', mine), null);
  assert.equal(resolveHandoffBranch(null, mine), null);
  assert.equal(resolveHandoffBranch('b1', []), null);
});

test('handoffSearch writes and drops `branch` together with view / order', () => {
  assert.equal(handoffSearch('', { handoff: true, orderId: null, branchId: 'b1' }), '?view=handoff&branch=b1');
  assert.equal(handoffSearch('', { handoff: true, orderId: 'o1', branchId: 'b1' }), '?view=handoff&branch=b1&order=o1');
  assert.equal(handoffSearch('?view=handoff&branch=b1&order=o1', { handoff: true, orderId: null, branchId: null }), '?view=handoff');
  assert.equal(handoffSearch('?view=handoff&branch=b1&order=o1', { handoff: false, orderId: null, branchId: 'b1' }), '');
});
