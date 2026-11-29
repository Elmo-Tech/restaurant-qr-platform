import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTENTION_GROUPS,
  TABLE_FILTERS,
  attentionGroupOf,
  compareTableNumbers,
  countTableFilters,
  matchesTableFilter,
  matchesTableSearch,
  normalizeDigits,
  pendingSummary,
  reconcileDisplayOrder,
  sameOrder,
  sortForAttention,
} from './attention-grid.ts';

// Tables T2: the pure rules behind the Attention-first Grid (order, filters, counts, search, held order).

function entry(tableNumber, { status = 'ACTIVE', ordering = 'AVAILABLE', session = null, board = true } = {}) {
  const table = { id: `t-${tableNumber}`, tableNumber, status };
  if (!board) return { table, board: null };
  const openSession = session
    ? { id: `s-${tableNumber}`, status: 'OPEN', openedAt: '2026-11-29T10:00:00.000Z', pendingOrderCount: session.pending ?? 0, orderCount: session.orders ?? 1 }
    : null;
  return { table, board: { table, branch: { id: 'b', name: 'Main' }, ordering, openSession } };
}

const ids = (entries) => entries.map((e) => e.table.tableNumber);

test('groups come from session state first, then table availability and ordering', () => {
  assert.equal(attentionGroupOf(entry('1', { session: { pending: 2 } })), 'pending');
  assert.equal(attentionGroupOf(entry('2', { session: { pending: 0 } })), 'occupied');
  assert.equal(attentionGroupOf(entry('3')), 'available');
  assert.equal(attentionGroupOf(entry('4', { ordering: 'CLOSED_BY_STAFF' })), 'closed');
  assert.equal(attentionGroupOf(entry('5', { status: 'INACTIVE', ordering: 'UNAVAILABLE' })), 'inactive');
  assert.equal(attentionGroupOf(entry('6', { board: false })), 'unknown');
  // A table deactivated while its session is open keeps the session's group: the orders still need attention.
  assert.equal(attentionGroupOf(entry('7', { status: 'INACTIVE', ordering: 'UNAVAILABLE', session: { pending: 1 } })), 'pending');
  assert.equal(attentionGroupOf(entry('8', { status: 'INACTIVE', ordering: 'UNAVAILABLE', session: {} })), 'occupied');
  assert.deepEqual(ATTENTION_GROUPS, ['pending', 'occupied', 'available', 'closed', 'inactive', 'unknown']);
});

test('the attention order puts pending tables first, then by group and natural table number', () => {
  const sorted = sortForAttention([
    entry('10'),
    entry('2', { ordering: 'CLOSED_BY_STAFF' }),
    entry('VIP-1', { status: 'INACTIVE', ordering: 'UNAVAILABLE' }),
    entry('12', { session: { pending: 1 } }),
    entry('3', { session: {} }),
    entry('1'),
    entry('9', { session: { pending: 5 } }),
    entry('new', { board: false }),
  ]);
  assert.deepEqual(ids(sorted), ['9', '12', '3', '1', '10', '2', 'VIP-1', 'new']);
});

test('the order inside a group never depends on counts or time, so a refresh of the same situation is identical', () => {
  const a = [entry('5', { session: { pending: 1 } }), entry('4', { session: { pending: 9 } })];
  const b = [entry('4', { session: { pending: 1 } }), entry('5', { session: { pending: 9 } })];
  assert.deepEqual(ids(sortForAttention(a)), ['4', '5']);
  assert.deepEqual(ids(sortForAttention(b)), ['4', '5']);
  // Input order does not matter either.
  assert.deepEqual(ids(sortForAttention([...a].reverse())), ['4', '5']);
});

test('table numbers sort naturally, including Arabic-Indic digits and mixed labels', () => {
  const sorted = ['10', '2', 'A10', 'A2', '١١', '1'].map((n) => entry(n).table).sort(compareTableNumbers);
  assert.deepEqual(sorted.map((t) => t.tableNumber), ['1', '2', '10', '١١', 'A2', 'A10']);
  assert.equal(normalizeDigits('طاولة ١٢ / ۳'), 'طاولة 12 / 3');
});

test('search matches the table number, ignoring case, spaces and Arabic-Indic digits', () => {
  assert.equal(matchesTableSearch(entry('12'), ''), true);
  assert.equal(matchesTableSearch(entry('12'), ' 1 '), true);
  assert.equal(matchesTableSearch(entry('12'), '١٢'), true);
  assert.equal(matchesTableSearch(entry('١٢'), '12'), true);
  assert.equal(matchesTableSearch(entry('VIP-2'), 'vip'), true);
  assert.equal(matchesTableSearch(entry('12'), '3'), false);
});

test('filters and counts are accurate: open = every open session; the rest are exact groups; no board row = all only', () => {
  const entries = [
    entry('1', { session: { pending: 2 } }),
    entry('2', { session: { pending: 1 } }),
    entry('3', { session: {} }),
    entry('4'),
    entry('5', { ordering: 'CLOSED_BY_STAFF' }),
    entry('6', { status: 'INACTIVE', ordering: 'UNAVAILABLE' }),
    entry('7', { board: false }),
  ];
  assert.deepEqual(TABLE_FILTERS, ['all', 'pending', 'open', 'available', 'closed', 'inactive']);
  assert.deepEqual(countTableFilters(entries), { all: 7, pending: 2, open: 3, available: 1, closed: 1, inactive: 1 });
  for (const filter of TABLE_FILTERS) {
    assert.equal(entries.filter((e) => matchesTableFilter(e, filter)).length, countTableFilters(entries)[filter]);
  }
  assert.deepEqual(countTableFilters([]), { all: 0, pending: 0, open: 0, available: 0, closed: 0, inactive: 0 });
});

test('the pending summary counts tables and the orders the board reports, nothing invented', () => {
  assert.deepEqual(pendingSummary([
    entry('1', { session: { pending: 2 } }),
    entry('2', { session: { pending: 1 } }),
    entry('3', { session: {} }),
    entry('4', { board: false }),
  ]), { tables: 2, orders: 3 });
  assert.deepEqual(pendingSummary([]), { tables: 0, orders: 0 });
});

test('a held order keeps positions, drops tables that left and appends new ones in attention order', () => {
  assert.deepEqual(reconcileDisplayOrder(null, ['a', 'b', 'c']), ['a', 'b', 'c']);
  assert.deepEqual(reconcileDisplayOrder(['a', 'b', 'c'], ['c', 'a', 'b']), ['a', 'b', 'c']);
  assert.deepEqual(reconcileDisplayOrder(['a', 'b', 'c'], ['d', 'c', 'a']), ['a', 'c', 'd']);
  assert.deepEqual(reconcileDisplayOrder([], ['x']), ['x']);
  assert.equal(sameOrder(['a', 'b'], ['a', 'b']), true);
  assert.equal(sameOrder(['a', 'b'], ['b', 'a']), false);
  assert.equal(sameOrder(['a'], ['a', 'b']), false);
});
