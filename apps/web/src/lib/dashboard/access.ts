import type { AuthContextMembership } from '../auth/types';
import { offersPickupAndDelivery, usesTableOrdering } from '../entitlements/access.ts';
import { canViewKitchen } from '../kitchen/capabilities.ts';
import { canManageMenu, canViewMenu } from '../menu/capabilities.ts';
import { canViewOrders } from '../orders/capabilities.ts';
import { canManageLanguages, canViewRestaurantSettings } from '../settings/capabilities.ts';
import { sessionCapabilities } from '../table-sessions/capabilities.ts';
import { canManageTables, canViewTables } from '../tables/capabilities.ts';
import { canViewAnalytics } from './capabilities.ts';

/**
 * What this member may see and do on the Dashboard. Derived ONLY from the actual `/auth/me` Membership
 * (`permissions`, `allBranches`, the package `features`) through the same capability functions the destination
 * pages use, never from `role` or `roleName`, so a custom Role behaves by what it holds. UX only: the Backend
 * enforces every request.
 */
export interface DashboardAccess {
  orders: boolean;
  /** `sessions.view` with table ordering: the live tables board. This is NOT access to the Tables page. */
  sessions: boolean;
  /** `tables.view`: reading the Restaurant QR state, and (with table ordering) the Tables page. */
  tables: boolean;
  manageTables: boolean;
  /** `menu.view`: reading the Guest menu link. */
  viewMenu: boolean;
  /** `menu.manage` with Restaurant-wide Branch scope. */
  manageMenu: boolean;
  /** `restaurant.manage` with Restaurant-wide Branch scope. */
  manageRestaurant: boolean;
  /** `restaurant.view`: the Settings area exists for this member. */
  settings: boolean;
  /** `kitchen.view` with the Kitchen package feature: the Kitchen board page admits this member. */
  kitchen: boolean;
  analytics: boolean;
  /** Restaurant-wide WhatsApp metrics and connection have separate permissions. */
  whatsappTracking: boolean;
  whatsappConnectionView: boolean;
  /** Roles that handle the bill (`orders.accept`); kitchen and floor staff do not see money. */
  money: boolean;
  /** Can the member actually accept an order: `orders.accept` on top of reading orders. Wording only, never a gate. */
  acceptOrders: boolean;
}

export function deriveDashboardAccess(membership: AuthContextMembership): DashboardAccess {
  const orders = canViewOrders(membership);
  return {
    orders,
    sessions: sessionCapabilities(membership).canView,
    tables: canViewTables(membership),
    manageTables: canManageTables(membership),
    viewMenu: canViewMenu(membership),
    manageMenu: canManageMenu(membership),
    manageRestaurant: canManageLanguages(membership),
    settings: canViewRestaurantSettings(membership),
    kitchen: canViewKitchen(membership),
    analytics: canViewAnalytics(membership),
    whatsappTracking: canViewAnalytics(membership) && membership.allBranches,
    whatsappConnectionView: membership.allBranches && canViewRestaurantSettings(membership),
    money: membership.permissions.includes('orders.accept'),
    acceptOrders: orders && membership.permissions.includes('orders.accept'),
  };
}

/** What the platform package includes for ordering channels. */
export function dashboardChannels(membership: AuthContextMembership): { table: boolean; pickupDelivery: boolean } {
  return { table: usesTableOrdering(membership), pickupDelivery: offersPickupAndDelivery(membership) };
}
