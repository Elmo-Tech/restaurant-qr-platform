import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardChannels, deriveDashboardAccess } from './access.ts';
import { dashboardDestinations } from './destinations.ts';
import { buildActionQueue, buildQuickActions } from './action-queue.ts';
import { membership, MAIN, OTHER, RESTAURANT_ID, order, sessionRow, source } from './d2-fixtures.mjs';

const base = `/staff/restaurants/${RESTAURANT_ID}`;
const ALL_SOURCES = [source('orders'), source('board'), source('qr')];

function queue(m, data = {}) {
  const access = deriveDashboardAccess(m);
  const destinations = dashboardDestinations({
    restaurantId: RESTAURANT_ID, access, channels: dashboardChannels(m), branchId: data.branchId ?? null,
  });
  const board = data.board ?? null;
  return buildActionQueue({
    access, destinations,
    orders: data.orders ?? null,
    activeRows: board,
    boardRowCount: board === null ? null : board.length,
    qr: data.qr,
    now: new Date(),
    sources: data.sources ?? ALL_SOURCES,
    setupVisible: data.setupVisible ?? false,
  });
}
const keys = (q) => q.items.map((item) => item.key);
const ORDERS_AND_SESSIONS = membership({ permissions: ['orders.view', 'sessions.view', 'tables.view', 'orders.accept'] });

test('pending orders appear exactly once, even when tables also hold pending orders', () => {
  const q = queue(ORDERS_AND_SESSIONS, {
    orders: [order('a', 'PENDING'), order('b', 'PENDING')],
    board: [sessionRow('1', { pending: 2 })],
    qr: { status: 'ACTIVE' },
  });
  assert.deepEqual(keys(q), ['pending']);
  assert.equal(q.items[0].count, 2);
  assert.equal(q.items[0].href, `${base}/orders?status=PENDING&sort=oldest`);
});

test('READY and pending are separate, truthful, actionable links that carry the selected Branch', () => {
  const q = queue(ORDERS_AND_SESSIONS, {
    branchId: OTHER.id,
    orders: [order('p', 'PENDING', { branch: OTHER }), order('r', 'READY', { branch: OTHER }), order('s', 'SERVED', { branch: OTHER })],
    board: [], qr: { status: 'ACTIVE' },
  });
  const byKey = Object.fromEntries(q.items.map((item) => [item.key, item]));
  assert.equal(byKey.pending.href, `${base}/orders?status=PENDING&sort=oldest&branch=${OTHER.id}`);
  assert.equal(byKey.ready.href, `${base}/orders?view=handoff&branch=${OTHER.id}`);
  assert.equal(byKey.pending.count, 1);
  assert.equal(byKey.ready.count, 1);
});

test('the pending entry is urgent only after the late threshold; age is the oldest order creation time', () => {
  const fresh = queue(ORDERS_AND_SESSIONS, { orders: [order('a', 'PENDING', { ageMinutes: 1 })], board: [], qr: { status: 'ACTIVE' } });
  assert.equal(fresh.items[0].tone, 'warning');
  const late = queue(ORDERS_AND_SESSIONS, { orders: [order('a', 'PENDING', { ageMinutes: 1 }), order('b', 'PENDING', { ageMinutes: 12 })], board: [], qr: { status: 'ACTIVE' } });
  assert.equal(late.items[0].tone, 'danger');
  assert.ok(Date.now() - new Date(late.items[0].oldestCreatedAt).getTime() > 11 * 60_000);
});

test('no orders access: no pending / ready entries even if data is present', () => {
  const m = membership({ permissions: ['sessions.view'] });
  const q = queue(m, { orders: [order('a', 'PENDING'), order('b', 'READY')], board: [] });
  assert.deepEqual(keys(q), []);
});

test('sessions.view only: the tables-with-pending entry is shown without a link and without an accept cue', () => {
  const m = membership({ permissions: ['sessions.view'] });
  const q = queue(m, { board: [sessionRow('1', { pending: 1 })], sources: [source('board')] });
  assert.deepEqual(keys(q), ['tables-pending']);
  assert.equal(q.items[0].href, null);
  assert.equal(q.items[0].canAccept, false);
});

test('sessions + tables without orders: links to the Branch of the most urgent waiting table', () => {
  const m = membership({ permissions: ['sessions.view', 'tables.view', 'orders.accept'] });
  const q = queue(m, {
    board: [sessionRow('1', { branch: OTHER, pending: 2 }), sessionRow('2', { branch: MAIN, pending: 1 })],
    qr: { status: 'ACTIVE' },
  });
  const item = q.items[0];
  assert.equal(item.key, 'tables-pending');
  assert.equal(item.href, `${base}/tables?branch=${OTHER.id}`);
  assert.equal(item.branchCount, 2);
  assert.equal(item.count, 2);
  // orders.accept without orders.view cannot accept anything: no accept cue.
  assert.equal(item.canAccept, false);
});

test('unknown sources produce no entries and never an all-clear', () => {
  const q = queue(ORDERS_AND_SESSIONS, { orders: null, board: null, qr: undefined, sources: [source('orders', 'failure'), source('board', 'failure'), source('qr', 'failure')] });
  assert.deepEqual(keys(q), []);
  assert.equal(q.incomplete, true);
});

test('an old empty read being refreshed, or a stale source, is incomplete (no all-clear)', () => {
  const refreshing = queue(ORDERS_AND_SESSIONS, { orders: [], board: [], qr: { status: 'ACTIVE' }, sources: [source('orders', 'empty', true), source('board'), source('qr')] });
  assert.equal(refreshing.incomplete, true);
  const stale = queue(ORDERS_AND_SESSIONS, { orders: [], board: [], qr: { status: 'ACTIVE' }, sources: [source('orders', 'stale'), source('board'), source('qr')] });
  assert.equal(stale.incomplete, true);
  const fresh = queue(ORDERS_AND_SESSIONS, { orders: [], board: [], qr: { status: 'ACTIVE' }, sources: ALL_SOURCES });
  assert.equal(fresh.incomplete, false);
  assert.deepEqual(keys(fresh), []);
});

test('a member who cannot read all of orders, sessions and tables never gets an all-clear', () => {
  for (const permissions of [['orders.view', 'sessions.view'], ['orders.view', 'tables.view'], ['sessions.view', 'tables.view']]) {
    const q = queue(membership({ permissions }), { orders: [], board: [], qr: { status: 'ACTIVE' } });
    assert.equal(q.incomplete, true, String(permissions));
  }
});

test('loading is reported only for sources the member reads', () => {
  const m = membership({ permissions: ['orders.view'] });
  assert.equal(queue(m, { sources: [source('orders', 'loading')] }).loading, true);
  assert.equal(queue(m, { sources: [source('orders', 'success')] }).loading, false);
});

test('a stale source keeps its last data in the queue but the queue is flagged incomplete', () => {
  const q = queue(ORDERS_AND_SESSIONS, {
    orders: [order('a', 'PENDING')], board: [], qr: { status: 'ACTIVE' },
    sources: [source('orders', 'stale'), source('board'), source('qr')],
  });
  assert.deepEqual(keys(q), ['pending']);
  assert.equal(q.incomplete, true);
});

test('Restaurant QR and no-tables setup entries need the manage permission and a destination; the setup guide hides duplicates', () => {
  const owner = membership({ permissions: ['orders.view', 'sessions.view', 'tables.view', 'tables.manage', 'restaurant.view', 'restaurant.manage'], allBranches: true });
  const q = queue(owner, { orders: [], board: [], qr: null });
  assert.deepEqual(keys(q), ['qr-none', 'no-tables']);
  assert.equal(q.items[0].href, `${base}/settings/guest-qr`);
  assert.equal(q.items[1].href, `${base}/tables`);
  assert.deepEqual(keys(queue(owner, { orders: [], board: [], qr: null, setupVisible: true })), []);
  assert.deepEqual(keys(queue(owner, { orders: [], board: [{ ...sessionRow('1') }], qr: { status: 'INACTIVE' } })), ['qr-inactive']);
  // Branch-scoped restaurant.manage cannot change the Restaurant QR: no entry.
  const scoped = membership({ permissions: ['orders.view', 'sessions.view', 'tables.view', 'restaurant.view', 'restaurant.manage'], allBranches: false });
  assert.deepEqual(keys(queue(scoped, { orders: [], board: [], qr: { status: 'INACTIVE' } })), []);
  // restaurant.view without tables.view: the QR settings page refuses them, so no link entry.
  const noTables = membership({ permissions: ['orders.view', 'restaurant.view', 'restaurant.manage'], allBranches: true });
  assert.deepEqual(keys(queue(noTables, { orders: [], board: [], qr: { status: 'INACTIVE' } })), []);
});

test('Kitchen is never a queue entry and no Kitchen count exists anywhere', () => {
  const m = membership({ permissions: ['orders.view', 'kitchen.view'] });
  const q = queue(m, { orders: [order('a', 'ACCEPTED'), order('b', 'PREPARING')], sources: [source('orders')] });
  assert.deepEqual(keys(q), []);
  const access = deriveDashboardAccess(m);
  const actions = buildQuickActions({ access, destinations: dashboardDestinations({ restaurantId: RESTAURANT_ID, access, channels: dashboardChannels(m), branchId: null }) });
  assert.deepEqual(actions, [{ key: 'kitchen', href: `${base}/kitchen` }]);
  assert.deepEqual(Object.keys(actions[0]).sort(), ['href', 'key']);
});

test('Quick actions never repeat pending-order work and drop Kitchen when the member cannot open it', () => {
  const m = membership({ permissions: ['orders.view', 'sessions.view', 'tables.view', 'menu.view'] });
  const access = deriveDashboardAccess(m);
  const destinations = dashboardDestinations({ restaurantId: RESTAURANT_ID, access, channels: dashboardChannels(m), branchId: MAIN.id });
  const actions = buildQuickActions({ access, destinations });
  assert.deepEqual(actions.map((a) => a.key), ['tables', 'copyLink']);
  assert.equal(actions[0].href, `${base}/tables?branch=${MAIN.id}`);
});
