import type { MessageKey } from '../i18n/messages';
import { isRestaurantOperational } from './types.ts';
import type {
  HelpAccess,
  HelpDestinationAvailability,
  HelpDestinationId,
  HelpUnavailableReason,
} from './types.ts';

/**
 * Every Staff page the assistant may link to, with the rule that decides whether THIS user is offered it.
 *
 * Each rule mirrors the guard of the page it points at (the page's own `canView...` / `uses...` checks, and the
 * sidebar for section roots): the assistant never offers a link the page would refuse, and never invents a route.
 * It is a navigation hint only; the page and the Backend remain the authorization authority.
 * `destinations.test.mjs` pins the section roots to `buildDesktopNavigation`, the sidebar contract.
 */
interface DestinationDef {
  /** Path under `/staff/restaurants/<id>`; no query string (the assistant never carries scope into a page). */
  path: string;
  /** Existing page title: reused so the wording is the one the user sees on the page. */
  label: MessageKey;
  /** `null` when the page can be opened, otherwise why not. */
  blockedBy: (access: HelpAccess) => HelpUnavailableReason | null;
}

const permission = (ok: boolean): HelpUnavailableReason | null => (ok ? null : 'permission');

const DEFINITIONS: Record<HelpDestinationId, DestinationDef> = {
  dashboard: { path: '', label: 'nav.dashboard', blockedBy: () => null },
  orders: {
    path: '/orders',
    label: 'nav.orders',
    blockedBy: (a) =>
      !a.features.dashboardOrdering && !a.features.tableOrdering ? 'package' : permission(a.canViewOrders),
  },
  tables: {
    path: '/tables',
    label: 'tables.title',
    blockedBy: (a) => (!a.features.tableOrdering ? 'package' : permission(a.canViewTables)),
  },
  kitchen: {
    path: '/kitchen',
    label: 'nav.kitchen',
    blockedBy: (a) => (!a.features.kitchen ? 'package' : permission(a.canViewKitchen)),
  },
  menuHub: {
    path: '/menu/overview',
    label: 'menuHub.title',
    blockedBy: (a) => permission(a.canViewMenu || a.canViewSettings || a.canOpenPromotions),
  },
  menus: { path: '/menu', label: 'menuHub.menus', blockedBy: (a) => permission(a.canViewMenu) },
  newProduct: {
    path: '/menu/products/new',
    label: 'product.createTitle',
    // The page opens only for a Membership that can both see and change the Menu.
    blockedBy: (a) => (!a.canViewMenu ? 'permission' : !a.hasMenuManage ? 'permission' : a.canManageMenu ? null : 'branchScope'),
  },
  modifierLibrary: {
    path: '/menu/modifier-presets',
    label: 'menu.section.library',
    blockedBy: (a) => permission(a.canViewMenu),
  },
  menuImport: {
    path: '/menu/import',
    label: 'import.title',
    blockedBy: (a) =>
      !a.canViewMenu
        ? 'permission'
        : !a.features.menuImport
          ? 'package'
          : a.isDemo
            ? 'demo'
            : !a.hasMenuManage
              ? 'permission'
              : a.canManageMenu
                ? null
                : 'branchScope',
  },
  offers: {
    path: '/menu/offers',
    label: 'offers.title',
    blockedBy: (a) => (!a.canViewMenu ? 'permission' : a.features.offers ? null : 'package'),
  },
  promotions: {
    path: '/menu/promotions',
    label: 'promotions.title',
    blockedBy: (a) => (!a.features.promotions ? 'package' : permission(a.canOpenPromotions)),
  },
  guestExperience: {
    path: '/menu/guest-experience',
    label: 'menuHub.guest',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  announcements: {
    path: '/settings/announcements',
    label: 'menuHub.announcements',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  suggestions: {
    path: '/settings/suggestions',
    label: 'menuHub.suggestions',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  design: { path: '/settings/design', label: 'menuHub.design', blockedBy: (a) => permission(a.canViewSettings) },
  shareQr: {
    path: '/settings/guest-qr',
    label: 'menuHub.share',
    // The existing page needs both grants (settings.view and tables.view).
    blockedBy: (a) => permission(a.canViewSettings && a.canViewTables),
  },
  settingsHub: { path: '/settings/overview', label: 'nav.settings', blockedBy: (a) => permission(a.canViewSettings) },
  profile: {
    path: '/settings/profile',
    label: 'settingsHub.profile',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  ordering: {
    path: '/settings/ordering',
    label: 'settingsHub.ordering',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  branches: {
    path: '/settings/branches',
    label: 'settingsHub.branches',
    blockedBy: (a) => permission(a.canViewSettings && a.canViewBranches),
  },
  hours: { path: '/settings/hours', label: 'settingsHub.hours', blockedBy: (a) => permission(a.canViewBranches) },
  delivery: {
    path: '/settings/delivery',
    label: 'settingsHub.delivery',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  languages: {
    path: '/settings/languages',
    label: 'settingsHub.languages',
    blockedBy: (a) => permission(a.canViewSettings),
  },
  staff: { path: '/staff', label: 'nav.staff', blockedBy: (a) => permission(a.canViewStaff) },
  subscription: {
    path: '/subscription',
    label: 'nav.subscription',
    blockedBy: (a) => permission(a.canViewSubscription),
  },
};

export function destinationLabel(id: HelpDestinationId): MessageKey {
  return DEFINITIONS[id].label;
}

export function destinationAvailability(
  id: HelpDestinationId,
  access: HelpAccess,
): HelpDestinationAvailability {
  // A Restaurant that is not ACTIVE closes every page below except the Dashboard (each page's own guard answers
  // "not operational"), so nothing else is offered whatever the permissions or the package say.
  if (id !== 'dashboard' && !isRestaurantOperational(access)) return { available: false, reason: 'restaurantStatus' };
  const reason = DEFINITIONS[id].blockedBy(access);
  return reason === null ? { available: true } : { available: false, reason };
}

/** The href of an existing Staff page. Same encoding as the mobile navigation contract. */
export function destinationHref(id: HelpDestinationId, restaurantId: string): string {
  return `/staff/restaurants/${encodeURIComponent(restaurantId)}${DEFINITIONS[id].path}`;
}

/** Test hook: the registered ids. */
export function destinationIds(): HelpDestinationId[] {
  return Object.keys(DEFINITIONS) as HelpDestinationId[];
}
