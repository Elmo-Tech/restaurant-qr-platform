// Shared fixtures of the help-assistant unit tests (not a test file itself: it does not match `*.test.mjs`).
import { buildHelpAccess } from './access.ts';

export const ALL_FEATURES = {
  WHATSAPP_ORDERING: true,
  ORDER_TRACKING: true,
  SMART_SUGGESTIONS: true,
  MENU_TEMPLATES: true,
  DASHBOARD_ORDERING: true,
  TABLE_ORDERING: true,
  KITCHEN: true,
  OFFERS: true,
  MENU_IMPORT: true,
  PROMOTIONS: true,
};

export const OWNER_PERMISSIONS = [
  'menu.view', 'menu.manage', 'restaurant.view', 'restaurant.manage', 'branches.view', 'branches.manage',
  'tables.view', 'tables.manage', 'orders.view', 'orders.accept', 'orders.reject', 'orders.cancel',
  'orders.markServed', 'kitchen.view', 'kitchen.update', 'users.view', 'users.manage',
  'promotions.view', 'promotions.manage',
];

/** An `/auth/me` Membership, shaped like the Backend's answer, with overrides for exactly what a test varies. */
export function membership({ permissions = OWNER_PERMISSIONS, allBranches = true, features = {}, restaurant = {} } = {}) {
  return {
    id: 'm1',
    role: 'OWNER',
    roleId: 'r1',
    roleName: 'Owner',
    allBranches,
    permissions: [...permissions],
    restaurant: {
      id: 'rest-1',
      name: 'Test',
      status: 'ACTIVE',
      currencyCode: 'EGP',
      defaultLocale: 'en',
      logoAssetPath: null,
      coverAssetPath: null,
      pickupEnabled: true,
      deliveryEnabled: false,
      tableOrderingEnabled: true,
      whatsappOrderingEnabled: false,
      menuTemplate: 'classic',
      features: { ...ALL_FEATURES, ...features },
      contact: { whatsapp: '+201001234567' },
      qrStyle: { foregroundColor: '#000', backgroundColor: '#fff', showLogo: true, showName: true },
      ...restaurant,
    },
    branches: [
      { id: 'b1', name: 'Main', translations: [], status: 'ACTIVE' },
      { id: 'b2', name: 'Second', translations: [], status: 'ACTIVE' },
    ],
  };
}

export function accessFor(options) {
  return buildHelpAccess(membership(options));
}

export function contextFor(options = {}, { locale = 'en', topics = [], labelKey = null } = {}) {
  return { locale, access: accessFor(options), page: { labelKey, topics } };
}
