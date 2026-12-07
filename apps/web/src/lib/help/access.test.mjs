import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHelpAccess } from './access.ts';
import { accessFor, membership, OWNER_PERMISSIONS } from './test-fixtures.mjs';

test('an owner with every package feature can do everything the assistant explains', () => {
  const access = accessFor();
  assert.equal(access.allBranches, true);
  assert.equal(access.canManageMenu, true);
  assert.equal(access.canManageSettings, true);
  assert.equal(access.canCreateBranch, true);
  assert.equal(access.canEditBranchWhatsapp, true);
  assert.equal(access.canViewOrders, true);
  assert.equal(access.canViewKitchen, true);
  assert.equal(access.canViewSubscription, true);
  assert.equal(access.canManagePromotions, true);
  assert.equal(access.hasWhatsappNumber, true);
});

test('menu writes need menu.manage AND every branch; the permission alone is not enough', () => {
  const scoped = accessFor({ allBranches: false });
  assert.equal(scoped.hasMenuManage, true);
  assert.equal(scoped.canManageMenu, false);
  assert.equal(scoped.canCreateBranch, false);
  assert.equal(scoped.canEditBranchWhatsapp, false);
  assert.equal(scoped.canManageGenericQr, false);
  assert.equal(scoped.canManageBranches, true, 'a branch-scoped manager still edits the other branch fields');
  assert.equal(scoped.branchCount, 2);
});

test('package features gate pages even when the permission is present', () => {
  const access = accessFor({ features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false, KITCHEN: false } });
  assert.equal(access.canViewOrders, false);
  assert.equal(access.canViewKitchen, false);
  assert.equal(access.features.tableOrdering, false);
});

test('menu import is opt-in: a missing feature map means NOT available, and a demo restaurant is flagged', () => {
  const older = membership();
  delete older.restaurant.features;
  assert.equal(buildHelpAccess(older).features.menuImport, false);
  assert.equal(buildHelpAccess(older).features.whatsappOrdering, true, 'other features default to available');
  const demo = accessFor({ restaurant: { demoExpiresAt: '2030-01-01T00:00:00Z' } });
  assert.equal(demo.isDemo, true);
});

test('a single design package is detected from the allowed list, else from MENU_TEMPLATES', () => {
  assert.equal(accessFor({ restaurant: { allowedTemplates: ['CLASSIC'] } }).features.singleDesign, true);
  assert.equal(accessFor({ restaurant: { allowedTemplates: ['CLASSIC', 'LIST'] } }).features.singleDesign, false);
  assert.equal(accessFor({ features: { MENU_TEMPLATES: false } }).features.singleDesign, true);
});

test('the Restaurant switches and the WhatsApp number come from /auth/me', () => {
  const access = accessFor({
    restaurant: { pickupEnabled: false, deliveryEnabled: true, tableOrderingEnabled: false, whatsappOrderingEnabled: true, contact: { whatsapp: null } },
  });
  assert.deepEqual(access.channels, { pickup: false, delivery: true, table: false, whatsapp: true });
  assert.equal(access.hasWhatsappNumber, false);
});

test('a cashier-like account has no management access', () => {
  const access = accessFor({ permissions: ['orders.view', 'orders.accept', 'tables.view'] });
  assert.equal(access.canViewMenu, false);
  assert.equal(access.canViewSettings, false);
  assert.equal(access.canViewSubscription, false);
  assert.equal(access.canViewStaff, false);
  assert.equal(access.canViewOrders, true);
  assert.equal(access.canAcceptOrders, true);
  assert.ok(!OWNER_PERMISSIONS.includes('x'));
});

test('the Restaurant status is flattened so the assistant can respect it', () => {
  assert.equal(accessFor().restaurantStatus, 'ACTIVE');
  assert.equal(accessFor({ restaurant: { status: 'INACTIVE' } }).restaurantStatus, 'INACTIVE');
  assert.equal(accessFor({ restaurant: { status: 'SUSPENDED' } }).restaurantStatus, 'SUSPENDED');
  // Permissions and package are reported as they are: the status does not rewrite them (the destinations apply it).
  const suspended = accessFor({ restaurant: { status: 'SUSPENDED' } });
  assert.equal(suspended.canManageMenu, true);
  assert.equal(suspended.features.whatsappOrdering, true);
});
