import type { AuthContextMembership } from '../auth/types';
import { canViewMenu, canManageMenu, hasMenuManagePermission } from '../menu/capabilities.ts';
import { canOpenPromotions, canManagePromotions } from '../promotions/capabilities.ts';
import {
  canViewRestaurantSettings,
  hasRestaurantManagePermission,
  canManageLanguages,
} from '../settings/capabilities.ts';
import {
  canViewBranches,
  canManageBranches,
  canCreateBranch,
  canEditBranchWhatsapp,
} from '../branches/capabilities.ts';
import { canViewTables, canManageTables, canManageGenericQr } from '../tables/capabilities.ts';
import { canViewOrders } from '../orders/capabilities.ts';
import { canViewKitchen } from '../kitchen/capabilities.ts';
import { canViewStaff } from '../staff/capabilities.ts';
import {
  hasSingleMenuDesign,
  usesDashboardOrdering,
  usesMenuImport,
  usesOffers,
  usesTableOrdering,
  usesWhatsappOrdering,
  usesKitchen,
} from '../entitlements/access.ts';
import type { HelpAccess } from './types.ts';

/**
 * The assistant's view of the signed-in Membership: the SAME capability functions the sidebar, the mobile
 * navigation and the pages already use, flattened into serializable booleans so the server layout can hand them to
 * the client shell. Nothing is inferred from role names or package names; no new authorization rule is created.
 */
export function buildHelpAccess(membership: AuthContextMembership): HelpAccess {
  const restaurant = membership.restaurant;
  return {
    allBranches: membership.allBranches === true,
    branchCount: membership.branches.length,
    isDemo: Boolean(restaurant.demoExpiresAt),
    restaurantStatus: restaurant.status,

    canViewMenu: canViewMenu(membership),
    canManageMenu: canManageMenu(membership),
    hasMenuManage: hasMenuManagePermission(membership),
    canOpenPromotions: canOpenPromotions(membership),
    canManagePromotions: canManagePromotions(membership),

    canViewSettings: canViewRestaurantSettings(membership),
    hasRestaurantManage: hasRestaurantManagePermission(membership),
    // Order types, design, languages, announcements and suggestions all use this same rule on their pages.
    canManageSettings: canManageLanguages(membership),
    canViewBranches: canViewBranches(membership),
    canManageBranches: canManageBranches(membership),
    canCreateBranch: canCreateBranch(membership),
    canEditBranchWhatsapp: canEditBranchWhatsapp(membership),

    canViewTables: canViewTables(membership),
    canManageTables: canManageTables(membership),
    canManageGenericQr: canManageGenericQr(membership),
    canViewOrders: canViewOrders(membership),
    canViewKitchen: canViewKitchen(membership),
    canViewStaff: canViewStaff(membership),
    canViewSubscription: hasRestaurantManagePermission(membership),
    canAcceptOrders: membership.permissions.includes('orders.accept'),

    features: {
      whatsappOrdering: usesWhatsappOrdering(membership),
      dashboardOrdering: usesDashboardOrdering(membership),
      tableOrdering: usesTableOrdering(membership),
      kitchen: usesKitchen(membership),
      offers: usesOffers(membership),
      promotions: restaurant.features?.PROMOTIONS === true,
      menuImport: usesMenuImport(membership),
      singleDesign: hasSingleMenuDesign(membership),
    },
    channels: {
      pickup: restaurant.pickupEnabled,
      delivery: restaurant.deliveryEnabled,
      table: restaurant.tableOrderingEnabled,
      whatsapp: restaurant.whatsappOrderingEnabled,
    },
    hasWhatsappNumber: Boolean(restaurant.contact?.whatsapp),
  };
}
