import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardChannels, deriveDashboardAccess } from './access.ts';
import { authorizedScopeBranch, dashboardDestinations } from './destinations.ts';
import { readBranchParam } from '../staff/branch-scope-url.ts';
import { membership, MAIN, OTHER, RESTAURANT_ID, order } from './d2-fixtures.mjs';

const base = `/staff/restaurants/${RESTAURANT_ID}`;
const full = membership({
  permissions: ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'restaurant.view'],
  branches: [MAIN, OTHER],
});

function destinations(m, branchId) {
  return dashboardDestinations({ restaurantId: RESTAURANT_ID, access: deriveDashboardAccess(m), channels: dashboardChannels(m), branchId });
}

test('all-Branches links keep the exact URLs the P4.4 browser suite pins', () => {
  const d = destinations(full, null);
  assert.equal(d.orders, `${base}/orders`);
  assert.equal(d.pendingOrders, `${base}/orders?status=PENDING&sort=oldest`);
  assert.equal(d.handoff, `${base}/orders?view=handoff`);
  assert.equal(d.tables, `${base}/tables`);
  assert.equal(d.kitchen, `${base}/kitchen`);
  assert.equal(d.qrSettings, `${base}/settings/guest-qr`);
  assert.equal(d.orderRow(order('o1', 'PENDING')), `${base}/orders?order=o1`);
  assert.equal(d.orderRow(order('o2', 'READY', { branch: MAIN })), `${base}/orders?view=handoff&branch=${MAIN.id}&order=o2`);
});

test('the selected Branch is carried to Orders, pending Orders, Handoff and Tables, not to Kitchen or settings', () => {
  const d = destinations(full, OTHER.id);
  assert.equal(d.orders, `${base}/orders?branch=${OTHER.id}`);
  assert.equal(d.pendingOrders, `${base}/orders?status=PENDING&sort=oldest&branch=${OTHER.id}`);
  assert.equal(d.handoff, `${base}/orders?view=handoff&branch=${OTHER.id}`);
  assert.equal(d.tables, `${base}/tables?branch=${OTHER.id}`);
  assert.equal(d.kitchen, `${base}/kitchen`);
  assert.equal(d.qrSettings, `${base}/settings/guest-qr`);
  assert.equal(d.tablesInBranch(MAIN.id), `${base}/tables?branch=${MAIN.id}`);
});

test('a READY row opens Handoff in the order\u2019s own Branch whatever the selected scope; the session link carries no Branch', () => {
  const d = destinations(full, MAIN.id);
  assert.equal(d.orderRow(order('o3', 'READY', { branch: OTHER })), `${base}/orders?view=handoff&branch=${OTHER.id}&order=o3`);
  assert.equal(d.tableSession('s 1'), `${base}/tables?session=s%201`);
});

test('ids are encoded, never concatenated raw', () => {
  const d = destinations(full, 'a b&c');
  assert.equal(d.orders, `${base}/orders?branch=a%20b%26c`);
});

test('a scope that is not one of the member\u2019s Branches is dropped, never used as a link parameter', () => {
  assert.equal(authorizedScopeBranch('foreign', [MAIN, OTHER]), null);
  assert.equal(authorizedScopeBranch(null, [MAIN, OTHER]), null);
  assert.equal(authorizedScopeBranch(OTHER.id, [MAIN, OTHER]), OTHER.id);
  assert.equal(authorizedScopeBranch(OTHER.id, [MAIN]), null);
});

test('without orders access there is no Orders, pending or Handoff link, including per-row links', () => {
  const m = membership({ permissions: ['sessions.view'] });
  const d = destinations(m, MAIN.id);
  assert.deepEqual([d.orders, d.pendingOrders, d.handoff, d.orderRow(order('o', 'READY'))], [null, null, null, null]);
});

test('entry Branch parameter: only a single, safe value that is one of the Membership\u2019s Branches is honoured', () => {
  const branches = [MAIN, OTHER];
  assert.equal(readBranchParam(OTHER.id, branches), OTHER.id);
  assert.equal(readBranchParam([OTHER.id], branches), OTHER.id);
  assert.equal(readBranchParam(undefined, branches), null);
  assert.equal(readBranchParam('', branches), null);
  assert.equal(readBranchParam('foreign-branch', branches), null);
  assert.equal(readBranchParam([MAIN.id, OTHER.id], branches), null, 'a repeated key is ambiguous');
  assert.equal(readBranchParam('../etc', branches), null);
  assert.equal(readBranchParam('branch-main?x=1', branches), null);
  assert.equal(readBranchParam(OTHER.id, [MAIN]), null, 'a Branch outside this Membership is ignored');
  assert.equal(readBranchParam(OTHER.id, []), null);
});
