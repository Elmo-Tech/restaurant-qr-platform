/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
/**
 * Tables T2 fixture: a crowded Main Branch on top of the Tables T1 stub (`../tables-t1/stub-api.cjs`).
 * It only shapes the in-memory board the UI reads; it is NOT evidence about the Backend.
 *
 * Main Branch after `crowd()` (25 tables):
 *   pending  (open session, orders awaiting acceptance)  7 (2), 15 (1), 22 (3)
 *   occupied (open session, nothing pending)              1, 12
 *   closed   (no session, ordering closed by staff)       5, 20
 *   inactive (table inactive)                             9
 *   available                                              the other 16 numbers and "VIP-Terrace-12"
 */
const { session, BRANCH_MAIN } = require('../tables-t1/stub-api.cjs');

const ORDER = {
  pending: ['7', '15', '22'],
  occupied: ['1', '12'],
  closed: ['5', '20'],
  inactive: ['9'],
};
const AVAILABLE = [
  '2', '3', '4', '6', '8', '10', '11', '13', '14', '16', '17', '18', '19', '21', '23', '24', 'VIP-Terrace-12',
];
/** The attention order the grid must show for the crowded Main Branch. */
const EXPECTED_ORDER = [...ORDER.pending, ...ORDER.occupied, ...AVAILABLE, ...ORDER.closed, ...ORDER.inactive];

const tableId = (number) => (number === '1' ? 'table-main-1' : number === '3' ? 'table-main-3' : `table-main-n${number}`);

function pendingRound(orderId, roundNumber) {
  return {
    roundNumber,
    order: {
      id: orderId, status: 'PENDING', type: 'DINE_IN', createdAt: new Date().toISOString(), billable: false,
      currencyCode: 'EGP', totalAmount: '80.00',
      items: [{ productId: 'p-2', productNameSnapshot: 'Mint lemonade', variantName: null, unitPrice: '80.00', quantity: 1, lineTotal: '80.00', modifiers: [] }],
    },
  };
}

/** Sets how many orders of an open session await acceptance (the board's own `pendingOrderCount`). */
function setPending(stub, number, count) {
  const found = stub.state.sessions.find((s) => s.table.id === tableId(number) && s.status === 'OPEN');
  found.pendingOrderCount = count;
  found.orderCount = 1 + count;
  found.totals = { acceptedTotal: '120.00', pendingTotal: (80 * count).toFixed(2) };
  found.rounds = [found.rounds[0], ...Array.from({ length: count }, (_, i) => pendingRound(`${found.id}-p${i}`, i + 2))];
}

function openSessionAt(stub, number) {
  const table = stub.state.tables.find((t) => t.id === tableId(number));
  stub.state.sessions.push(session(`session-n${number}`, BRANCH_MAIN, table, `order-n${number}`));
}

function crowd(stub) {
  const existing = new Set(stub.state.tables.filter((t) => t.branchId === BRANCH_MAIN.id).map((t) => t.tableNumber));
  for (const number of [...EXPECTED_ORDER]) {
    if (existing.has(number)) continue;
    stub.state.tables.push({ id: tableId(number), tableNumber: number, status: 'ACTIVE', branchId: BRANCH_MAIN.id, ordering: 'AVAILABLE' });
  }
  for (const number of ['7', '15', '22', '12']) openSessionAt(stub, number);
  setPending(stub, '7', 2);
  setPending(stub, '15', 1);
  setPending(stub, '22', 3);
  for (const number of ORDER.closed) stub.state.tables.find((t) => t.id === tableId(number)).ordering = 'CLOSED_BY_STAFF';
  const inactive = stub.state.tables.find((t) => t.id === tableId('9'));
  inactive.status = 'INACTIVE';
  inactive.ordering = 'UNAVAILABLE';
}

module.exports = { crowd, setPending, openSessionAt, tableId, EXPECTED_ORDER, ORDER, AVAILABLE };
