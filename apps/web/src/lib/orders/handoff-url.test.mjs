import test from 'node:test';
import assert from 'node:assert/strict';
import { handoffSearch, isValidOrderId, parseHandoffSearchParams, parseHandoffUrl } from './handoff-url.ts';

// Phase 4.2: `?view=handoff&order=` validation and URL building.
test('only exactly one `view=handoff` enters Handoff mode', () => {
  assert.equal(parseHandoffUrl(['handoff'], []).handoff, true);
  for (const view of [[], ['active'], ['Handoff'], ['HANDOFF'], [' handoff'], [''], ['handoff', 'handoff'], ['handoff', 'active']]) {
    assert.deepEqual(parseHandoffUrl(view, ['abc']), { handoff: false, orderId: null, invalidOrder: false }, JSON.stringify(view));
  }
});

test('a valid order id is accepted in Handoff mode, UUIDs included', () => {
  assert.deepEqual(parseHandoffUrl(['handoff'], ['0b8f3c1e-52a4-4f0e-9d7a-3c1f2b8a9e10']), {
    handoff: true,
    orderId: '0b8f3c1e-52a4-4f0e-9d7a-3c1f2b8a9e10',
    invalidOrder: false,
  });
  assert.equal(parseHandoffUrl(['handoff'], ['order-ready-1']).orderId, 'order-ready-1');
});

test('an empty `order=` is simply no order; a missing one too', () => {
  assert.deepEqual(parseHandoffUrl(['handoff'], ['']), { handoff: true, orderId: null, invalidOrder: false });
  assert.deepEqual(parseHandoffUrl(['handoff'], []), { handoff: true, orderId: null, invalidOrder: false });
});

test('a malformed, oversized or repeated order id opens nothing and is reported as invalid', () => {
  for (const bad of ['../secrets', 'a/b', 'a b', 'a?x=1', 'a%2Fb', '<script>', 'x'.repeat(65), 'é', 'a.b', '#', '..']) {
    assert.deepEqual(parseHandoffUrl(['handoff'], [bad]), { handoff: true, orderId: null, invalidOrder: true }, bad);
    assert.equal(isValidOrderId(bad), false, bad);
  }
  assert.deepEqual(parseHandoffUrl(['handoff'], ['one', 'two']), { handoff: true, orderId: null, invalidOrder: true });
  assert.equal(isValidOrderId('x'.repeat(64)), true);
});

test('an order id outside Handoff mode is never reported by this parser (the existing Orders deep link is untouched)', () => {
  assert.deepEqual(parseHandoffUrl([], ['order-1']), { handoff: false, orderId: null, invalidOrder: false });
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
