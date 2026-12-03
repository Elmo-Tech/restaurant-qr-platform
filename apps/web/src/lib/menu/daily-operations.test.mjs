import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveDailyOperations, isChipActive, toggleChip } from './daily-operations.ts';

const product = (id, overrides = {}) => ({ id, status: 'ACTIVE', availability: 'AVAILABLE', ...overrides });
const NONE = { search: '', status: 'ALL', availability: 'ALL' };

test('counts sold-out and hidden products separately, from the loaded list only', () => {
  const list = [
    product('a'),
    product('b', { availability: 'SOLD_OUT' }),
    product('c', { availability: 'SOLD_OUT' }),
    product('d', { status: 'INACTIVE' }),
  ];
  assert.deepEqual(deriveDailyOperations(list, { failed: false }), { soldOut: 2, hidden: 1 });
});

test('availability and visibility are independent: a hidden, sold-out product is counted under both', () => {
  const list = [product('a', { status: 'INACTIVE', availability: 'SOLD_OUT' }), product('b')];
  assert.deepEqual(deriveDailyOperations(list, { failed: false }), { soldOut: 1, hidden: 1 });
  // A hidden product that is still "available" is not a sold-out product, and a sold-out active one is not hidden.
  assert.deepEqual(deriveDailyOperations([product('a', { status: 'INACTIVE' })], { failed: false }), { soldOut: 0, hidden: 1 });
  assert.deepEqual(deriveDailyOperations([product('a', { availability: 'SOLD_OUT' })], { failed: false }), { soldOut: 1, hidden: 0 });
});

test('nothing to act on means no strip', () => {
  assert.equal(deriveDailyOperations([], { failed: false }), null);
  assert.equal(deriveDailyOperations([product('a'), product('b')], { failed: false }), null);
});

test('no count is claimed while the list is loading or after a failed load, even if rows are still on screen', () => {
  assert.equal(deriveDailyOperations(null, { failed: false }), null); // loading
  assert.equal(deriveDailyOperations(null, { failed: true }), null);
  const stale = [product('a', { availability: 'SOLD_OUT' })];
  assert.equal(deriveDailyOperations(stale, { failed: true }), null); // older than the Backend: unknown, not "1"
  assert.deepEqual(deriveDailyOperations(stale, { failed: false }), { soldOut: 1, hidden: 0 });
});

test('a confirmed availability change is reflected by the next derivation, with nothing carried over', () => {
  const before = [product('a', { availability: 'SOLD_OUT' }), product('b')];
  assert.deepEqual(deriveDailyOperations(before, { failed: false }), { soldOut: 1, hidden: 0 });
  const after = before.map((p) => (p.id === 'a' ? { ...p, availability: 'AVAILABLE' } : p));
  assert.equal(deriveDailyOperations(after, { failed: false }), null);
});

test('a chip applies its own filter and clears the search and the other filter, so the rows match the count', () => {
  const busy = { search: 'burger', status: 'ACTIVE', availability: 'AVAILABLE' }; // neither chip applied yet
  assert.deepEqual(toggleChip('soldOut', busy), { search: '', status: 'ALL', availability: 'SOLD_OUT' });
  assert.deepEqual(toggleChip('hidden', busy), { search: '', status: 'INACTIVE', availability: 'ALL' });
  assert.deepEqual(toggleChip('soldOut', NONE), { search: '', status: 'ALL', availability: 'SOLD_OUT' });
});

test('tapping an applied chip clears only its own filter', () => {
  const both = { search: 'x', status: 'INACTIVE', availability: 'SOLD_OUT' };
  assert.deepEqual(toggleChip('soldOut', both), { search: 'x', status: 'INACTIVE', availability: 'ALL' });
  assert.deepEqual(toggleChip('hidden', both), { search: 'x', status: 'ALL', availability: 'SOLD_OUT' });
  assert.equal(isChipActive('soldOut', both), true);
  assert.equal(isChipActive('hidden', both), true);
  assert.equal(isChipActive('soldOut', NONE), false);
  assert.equal(isChipActive('hidden', { ...NONE, status: 'ACTIVE' }), false);
});
