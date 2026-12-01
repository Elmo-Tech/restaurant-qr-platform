import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dashboardChannels, deriveDashboardAccess } from './access.ts';
import { dashboardDestinations } from './destinations.ts';
import { buildQuickActions } from './action-queue.ts';
import { membership, RESTAURANT_ID } from './d2-fixtures.mjs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const pages = '../../app/staff/restaurants/[restaurantId]';

function destinationsFor(m, branchId = null) {
  return dashboardDestinations({
    restaurantId: RESTAURANT_ID,
    access: deriveDashboardAccess(m),
    channels: dashboardChannels(m),
    branchId,
  });
}

/**
 * The guards of the destination pages, modelled independently of the Dashboard code and tied to the real page
 * sources by the contract test below. A Dashboard link must exist exactly when the page admits the member.
 */
function pageAdmits(m) {
  const has = (key) => m.permissions.includes(key);
  const f = m.restaurant.features;
  const ordersPackage = f.DASHBOARD_ORDERING || f.TABLE_ORDERING;
  return {
    orders: ordersPackage && has('orders.view'),
    kitchen: f.KITCHEN && ordersPackage && has('kitchen.view'),
    tables: f.TABLE_ORDERING && has('tables.view'),
    qrSettings: has('restaurant.view') && has('tables.view'),
  };
}

test('the destination page guards modelled here are the real ones', () => {
  const orders = read(`${pages}/orders/page.tsx`);
  const kitchen = read(`${pages}/kitchen/page.tsx`);
  const tables = read(`${pages}/tables/page.tsx`);
  const qr = read(`${pages}/settings/guest-qr/page.tsx`);
  assert.match(orders, /!receivesDashboardOrders\(membership\)/);
  assert.match(orders, /!canViewOrders\(membership\)/);
  assert.match(kitchen, /!usesKitchen\(membership\)/);
  assert.match(kitchen, /!canViewKitchen\(membership\)/);
  assert.match(tables, /!usesTableOrdering\(membership\)/);
  assert.match(tables, /!canViewTables\(membership\)/);
  // Tables is NOT admitted by sessions.view: the page checks tables.view only.
  assert.doesNotMatch(tables, /sessionCapabilities\(membership\)\.canView/);
  assert.match(qr, /!canViewRestaurantSettings\(membership\)/);
  assert.match(qr, /!canViewTables\(membership\)/);
  const capability = {
    orders: read('../orders/capabilities.ts'),
    kitchen: read('../kitchen/capabilities.ts'),
    tables: read('../tables/capabilities.ts'),
  };
  assert.match(capability.orders, /'orders\.view'/);
  assert.match(capability.kitchen, /'kitchen\.view'/);
  assert.match(capability.tables, /'tables\.view'/);
});

test('every permission set x package combination: a link exists exactly when its destination admits the member', () => {
  const keys = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'restaurant.view', 'menu.view', 'orders.accept'];
  const featureKeys = ['DASHBOARD_ORDERING', 'TABLE_ORDERING', 'KITCHEN'];
  let combinations = 0;
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const permissions = keys.filter((_, index) => mask & (1 << index));
    for (let featureMask = 0; featureMask < 1 << featureKeys.length; featureMask++) {
      const features = Object.fromEntries(featureKeys.map((key, index) => [key, Boolean(featureMask & (1 << index))]));
      const m = membership({ permissions, features });
      const admits = pageAdmits(m);
      const d = destinationsFor(m);
      assert.equal(d.orders !== null, admits.orders, `orders ${permissions} ${JSON.stringify(features)}`);
      assert.equal(d.pendingOrders !== null, admits.orders);
      assert.equal(d.handoff !== null, admits.orders);
      assert.equal(d.kitchen !== null, admits.kitchen, `kitchen ${permissions} ${JSON.stringify(features)}`);
      assert.equal(d.tables !== null, admits.tables, `tables ${permissions} ${JSON.stringify(features)}`);
      assert.equal(d.tableSession('s') !== null, admits.tables);
      assert.equal(d.qrSettings !== null, admits.qrSettings, `qr ${permissions}`);
      combinations++;
    }
  }
  assert.equal(combinations, 1024);
});

test('sessions.view alone reads the board but gets no Tables destination (the corrected mismatch)', () => {
  const m = membership({ permissions: ['sessions.view'] });
  const access = deriveDashboardAccess(m);
  assert.equal(access.sessions, true);
  assert.equal(access.tables, false);
  const d = destinationsFor(m);
  assert.equal(d.tables, null);
  assert.equal(d.tablesInBranch('branch-main'), null);
  assert.equal(d.tableSession('abc'), null);
  assert.equal(d.qrSettings, null);
  assert.deepEqual(buildQuickActions({ access, destinations: d }), []);
});

test('tables.view without sessions.view opens Tables but has no live board', () => {
  const m = membership({ permissions: ['tables.view'] });
  const access = deriveDashboardAccess(m);
  assert.equal(access.sessions, false);
  assert.equal(destinationsFor(m).tables, '/staff/restaurants/rest-1/tables');
});

test('the role name and role kind never change what is offered; only permissions, scope and package do', () => {
  const permissions = ['orders.view', 'kitchen.view', 'tables.view', 'menu.view'];
  const reference = deriveDashboardAccess(membership({ permissions, role: 'WAITER', roleName: 'Waiter' }));
  for (const [role, roleName] of [['OWNER', 'Owner'], ['KITCHEN', 'Kitchen'], ['CASHIER', 'Cashier'], ['MANAGER', 'Custom: Floor lead'], ['WAITER', '']]) {
    assert.deepEqual(deriveDashboardAccess(membership({ permissions, role, roleName })), reference);
  }
  // An OWNER-labelled membership holding nothing gets nothing.
  const empty = destinationsFor(membership({ permissions: [], role: 'OWNER', roleName: 'Owner' }));
  assert.deepEqual([empty.orders, empty.kitchen, empty.tables, empty.qrSettings, empty.handoff], [null, null, null, null, null]);
  // A KITCHEN-labelled membership with only orders.view is not offered Kitchen.
  assert.equal(destinationsFor(membership({ permissions: ['orders.view'], role: 'KITCHEN', roleName: 'Kitchen' })).kitchen, null);
});

test('Kitchen needs kitchen.view AND the package feature AND an ordering channel; kitchen.update alone is not access', () => {
  const m = (permissions, features) => destinationsFor(membership({ permissions, features })).kitchen;
  assert.equal(m(['kitchen.view'], {}), '/staff/restaurants/rest-1/kitchen');
  assert.equal(m(['kitchen.view'], { KITCHEN: false }), null);
  assert.equal(m(['kitchen.view'], { DASHBOARD_ORDERING: false, TABLE_ORDERING: false }), null);
  assert.equal(m(['kitchen.update'], {}), null);
  assert.equal(m(['kitchen.view', 'orders.view'], { TABLE_ORDERING: false }), '/staff/restaurants/rest-1/kitchen');
});

test('read-only access never exposes mutation-only actions', () => {
  const readOnly = membership({ permissions: ['orders.view', 'sessions.view', 'tables.view', 'analytics.view', 'restaurant.view'] });
  const access = deriveDashboardAccess(readOnly);
  assert.equal(access.acceptOrders, false);
  assert.equal(access.manageMenu, false);
  assert.equal(access.manageTables, false);
  assert.equal(access.manageRestaurant, false);
  assert.equal(access.viewMenu, false);
  const keys = buildQuickActions({ access, destinations: destinationsFor(readOnly) }).map((action) => action.key);
  assert.deepEqual(keys, ['tables']);
});

test('menu actions follow menu.view and full-scope menu.manage', () => {
  const keys = (m) => buildQuickActions({ access: deriveDashboardAccess(m), destinations: destinationsFor(m) }).map((a) => a.key);
  assert.deepEqual(keys(membership({ permissions: ['menu.view'] })), ['copyLink']);
  // menu.manage on a Branch-scoped membership does not allow the Restaurant-wide sold-out action.
  assert.deepEqual(keys(membership({ permissions: ['menu.view', 'menu.manage'], allBranches: false })), ['copyLink']);
  assert.deepEqual(keys(membership({ permissions: ['menu.view', 'menu.manage'], allBranches: true })), ['soldOut', 'copyLink']);
  // The guest-link route requires menu.view: menu.manage without it must not show the copy button.
  assert.deepEqual(keys(membership({ permissions: ['menu.manage'], allBranches: true })), ['soldOut']);
});

test('restaurant-wide controls keep their full-scope semantics', () => {
  const branchScoped = deriveDashboardAccess(membership({ permissions: ['restaurant.manage', 'restaurant.view', 'analytics.view', 'orders.view'], allBranches: false }));
  assert.equal(branchScoped.manageRestaurant, false);
  assert.equal(branchScoped.whatsappTracking, false);
  assert.equal(branchScoped.whatsappConnectionView, false);
  const fullScope = deriveDashboardAccess(membership({ permissions: ['restaurant.manage', 'restaurant.view', 'analytics.view', 'orders.view'], allBranches: true }));
  assert.equal(fullScope.manageRestaurant, true);
  assert.equal(fullScope.whatsappTracking, true);
  assert.equal(fullScope.whatsappConnectionView, true);
});

test('package entitlements remove ordering, sessions and tables independently', () => {
  const permissions = ['orders.view', 'sessions.view', 'tables.view'];
  const noTables = deriveDashboardAccess(membership({ permissions, features: { TABLE_ORDERING: false } }));
  assert.equal(noTables.orders, true);
  assert.equal(noTables.sessions, false);
  const noOrders = deriveDashboardAccess(membership({ permissions, features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false } }));
  assert.equal(noOrders.orders, false);
});
