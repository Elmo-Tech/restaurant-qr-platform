import test from 'node:test';
import assert from 'node:assert/strict';
import { destinationAvailability, destinationHref, destinationIds } from './destinations.ts';
import { HELP_DESTINATION_IDS } from './types.ts';
import { buildDesktopNavigation } from '../staff/desktop-navigation.ts';
import { accessFor, OWNER_PERMISSIONS } from './test-fixtures.mjs';

const reason = (id, options) => {
  const result = destinationAvailability(id, accessFor(options));
  return result.available ? null : result.reason;
};

test('every registered destination is declared in the id list, and the other way round', () => {
  assert.deepEqual([...destinationIds()].sort(), [...HELP_DESTINATION_IDS].sort());
});

test('hrefs are existing Staff routes under the Restaurant workspace, encoded like the mobile navigation', () => {
  assert.equal(destinationHref('dashboard', 'abc'), '/staff/restaurants/abc');
  assert.equal(destinationHref('orders', 'abc'), '/staff/restaurants/abc/orders');
  assert.equal(destinationHref('shareQr', 'a b'), '/staff/restaurants/a%20b/settings/guest-qr');
  for (const id of HELP_DESTINATION_IDS) {
    assert.match(destinationHref(id, 'r1'), /^\/staff\/restaurants\/r1(\/[a-z-]+)*$/);
    assert.ok(!destinationHref(id, 'r1').includes('?'), 'no query string: the assistant never carries scope into a page');
  }
});

test('the section roots agree with the sidebar contract for every access combination', () => {
  const sectionOf = { orders: 'orders', tables: 'tables', kitchen: 'kitchen', staff: 'staff', subscription: 'subscription', settingsHub: 'settings', menuHub: 'menu' };
  const permissionSets = [
    OWNER_PERMISSIONS,
    ['orders.view'],
    ['orders.view', 'tables.view'],
    ['kitchen.view', 'orders.view'],
    ['menu.view'],
    ['restaurant.view'],
    ['restaurant.view', 'restaurant.manage'],
    ['users.view'],
    [],
  ];
  const packages = [{}, { DASHBOARD_ORDERING: false, TABLE_ORDERING: false }, { TABLE_ORDERING: false }, { KITCHEN: false }];
  for (const permissions of permissionSets) {
    for (const features of packages) {
      const options = { permissions, features };
      const access = accessFor(options);
      const sidebar = buildDesktopNavigation('r1', {
        canViewMenu: access.canViewMenu || access.canOpenPromotions,
        canViewOrders: access.canViewOrders,
        canViewTables: access.canViewTables,
        canViewKitchen: access.canViewKitchen,
        canViewStaff: access.canViewStaff,
        canViewRestaurantSettings: access.canViewSettings,
        canViewSubscription: access.canViewSubscription,
        packageHides: { orders: !access.features.dashboardOrdering && !access.features.tableOrdering, tables: !access.features.tableOrdering },
      }).flatMap((group) => group.items.map((item) => item.key));
      for (const [id, section] of Object.entries(sectionOf)) {
        assert.equal(
          reason(id, options) === null,
          sidebar.includes(section),
          `${id} for ${permissions.join(',') || 'no permissions'} / ${JSON.stringify(features)}`,
        );
      }
    }
  }
});

test('Branch scope: writing destinations need every branch, reading ones do not', () => {
  assert.equal(reason('newProduct', { allBranches: false }), 'branchScope');
  assert.equal(reason('newProduct', { allBranches: true }), null);
  assert.equal(reason('menus', { allBranches: false }), null);
  assert.equal(reason('menuImport', { allBranches: false }), 'branchScope');
});

test('package reasons are reported as package, not as a missing permission', () => {
  assert.equal(reason('offers', { features: { OFFERS: false } }), 'package');
  assert.equal(reason('promotions', { features: { PROMOTIONS: false } }), 'package');
  assert.equal(reason('menuImport', { features: { MENU_IMPORT: false } }), 'package');
  assert.equal(reason('tables', { features: { TABLE_ORDERING: false } }), 'package');
  assert.equal(reason('kitchen', { features: { KITCHEN: false } }), 'package');
  assert.equal(reason('orders', { features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false } }), 'package');
});

test('menu import is never offered in a demo restaurant', () => {
  assert.equal(reason('menuImport', { restaurant: { demoExpiresAt: '2030-01-01T00:00:00Z' } }), 'demo');
});

test('pages that need two grants need both (Share Menu & QR, Branches, Add product)', () => {
  assert.equal(reason('shareQr', { permissions: ['restaurant.view'] }), 'permission');
  assert.equal(reason('shareQr', { permissions: ['restaurant.view', 'tables.view'] }), null);
  assert.equal(reason('branches', { permissions: ['restaurant.view'] }), 'permission');
  assert.equal(reason('branches', { permissions: ['restaurant.view', 'branches.view'] }), null);
  assert.equal(reason('newProduct', { permissions: ['menu.view'] }), 'permission');
});

test('My subscription needs restaurant.manage, not just restaurant.view', () => {
  assert.equal(reason('subscription', { permissions: ['restaurant.view'] }), 'permission');
  assert.equal(reason('subscription', { permissions: ['restaurant.manage'] }), null);
});

test('with no permissions only the Dashboard is offered', () => {
  const open = HELP_DESTINATION_IDS.filter((id) => reason(id, { permissions: [] }) === null);
  assert.deepEqual(open, ['dashboard']);
});

test('a Restaurant that is not ACTIVE closes every page except the Dashboard, for every permission and package', () => {
  const accounts = [
    {}, { permissions: [] }, { allBranches: false }, { permissions: ['restaurant.view', 'restaurant.manage', 'tables.view'] },
    { features: { OFFERS: false } },
  ];
  for (const status of ['INACTIVE', 'SUSPENDED']) {
    for (const account of accounts) {
      for (const id of HELP_DESTINATION_IDS) {
        const result = destinationAvailability(id, accessFor({ ...account, restaurant: { status } }));
        if (id === 'dashboard') assert.deepEqual(result, { available: true }, `${status} dashboard`);
        else assert.deepEqual(result, { available: false, reason: 'restaurantStatus' }, `${status} ${id}`);
      }
    }
  }
});

test('an ACTIVE Restaurant is unchanged: the status never blocks, and the reasons stay permission / package / scope', () => {
  assert.equal(reason('menus', { restaurant: { status: 'ACTIVE' } }), null);
  assert.equal(reason('offers', { features: { OFFERS: false }, restaurant: { status: 'ACTIVE' } }), 'package');
  assert.equal(reason('newProduct', { allBranches: false, restaurant: { status: 'ACTIVE' } }), 'branchScope');
});
