import type { MessageKey } from '../i18n/messages';
import type { RestaurantStatus } from '../auth/types';

/**
 * F2 -- the Staff help assistant. Everything here is plain data and pure functions: no React, no network, no
 * storage. The assistant is READ-ONLY: an answer can explain, and it can offer a link to an EXISTING Staff page.
 * It never calls the Backend and never changes anything.
 */

export type HelpLocale = 'en' | 'ar';

/** One text in both Staff languages. Requiring both keeps the two from drifting apart (compile-time parity). */
export interface Localized {
  en: string;
  ar: string;
}

/** The categories the assistant is organised in (the F2 scope). */
export const HELP_CATEGORY_IDS = [
  'menu',
  'products',
  'branches',
  'whatsapp',
  'orders',
  'qr',
  'design',
  'subscription',
] as const;

export type HelpCategoryId = (typeof HELP_CATEGORY_IDS)[number];

/**
 * What the signed-in Membership can do and what the platform package gives the Restaurant, flattened into plain
 * booleans. Derived ONLY from the `/auth/me` Membership by `buildHelpAccess` (never from role names).
 * Advisory UX context: the pages and the Backend stay the authorization authority.
 */
export interface HelpAccess {
  /** `true` when the Membership covers every Branch of the Restaurant. */
  allBranches: boolean;
  /** How many Branches an assigned-Branches Membership covers (the Restaurant's own list when `allBranches`). */
  branchCount: number;
  /** A temporary demo restaurant (DEC-060). */
  isDemo: boolean;
  /**
   * The Restaurant's operational status. Every Staff page except the Dashboard and the account page answers
   * "not operational" while it is not `ACTIVE`, whatever the permissions or the package say.
   */
  restaurantStatus: RestaurantStatus;

  /** `menu.view`. */
  canViewMenu: boolean;
  /** `menu.manage` AND every Branch (the Menu writes need both). */
  canManageMenu: boolean;
  /** `menu.manage`, whatever the Branch scope. */
  hasMenuManage: boolean;
  /** `promotions.view` AND the PROMOTIONS package feature. */
  canOpenPromotions: boolean;
  canManagePromotions: boolean;

  /** `restaurant.view`. */
  canViewSettings: boolean;
  /** `restaurant.manage`, whatever the Branch scope. */
  hasRestaurantManage: boolean;
  /** `restaurant.manage` AND every Branch. */
  canManageSettings: boolean;
  canViewBranches: boolean;
  canManageBranches: boolean;
  canCreateBranch: boolean;
  canEditBranchWhatsapp: boolean;

  canViewTables: boolean;
  canManageTables: boolean;
  /** `tables.manage` AND every Branch: the Restaurant QR (pickup and delivery). */
  canManageGenericQr: boolean;
  /** `orders.view` AND orders reach the dashboard. */
  canViewOrders: boolean;
  /** `kitchen.view` AND the kitchen package feature. */
  canViewKitchen: boolean;
  canViewStaff: boolean;
  /** `restaurant.manage`: the My subscription page. */
  canViewSubscription: boolean;
  /** Orders actions: the permission strings of the order lifecycle. */
  canAcceptOrders: boolean;

  /** What the package includes (DEC-043). */
  features: {
    whatsappOrdering: boolean;
    dashboardOrdering: boolean;
    tableOrdering: boolean;
    kitchen: boolean;
    offers: boolean;
    promotions: boolean;
    /** Menu import is an opt-in platform feature, not blocked in a demo. */
    menuImport: boolean;
    /** One Guest menu design only. */
    singleDesign: boolean;
  };

  /** What the Restaurant itself switched on (Settings), as `/auth/me` reports it. */
  channels: {
    pickup: boolean;
    delivery: boolean;
    table: boolean;
    whatsapp: boolean;
  };
  /** The Restaurant's primary WhatsApp number is set. */
  hasWhatsappNumber: boolean;
}

/** `true` only for an ACTIVE Restaurant (the pages' own `status !== 'ACTIVE'` guard). */
export function isRestaurantOperational(access: Pick<HelpAccess, 'restaurantStatus'>): boolean {
  return access.restaurantStatus === 'ACTIVE';
}

/** Which Staff page the user is on, as far as the assistant cares. */
export interface HelpPageContext {
  /** The page's own heading key, for the "you are here" line; `null` when the page has none. */
  labelKey: MessageKey | null;
  /** The categories this page is about, most relevant first: they rank the suggestions. */
  topics: readonly HelpCategoryId[];
}

export interface HelpContext {
  locale: HelpLocale;
  access: HelpAccess;
  page: HelpPageContext;
}

/* ------------------------------------------------------------------ destinations */

/** Every existing Staff page an answer may link to. Adding a link means adding it here, with its availability. */
export const HELP_DESTINATION_IDS = [
  'dashboard',
  'orders',
  'tables',
  'kitchen',
  'menuHub',
  'menus',
  'newProduct',
  'modifierLibrary',
  'menuImport',
  'offers',
  'promotions',
  'guestExperience',
  'announcements',
  'suggestions',
  'design',
  'shareQr',
  'settingsHub',
  'profile',
  'ordering',
  'branches',
  'hours',
  'delivery',
  'languages',
  'staff',
  'subscription',
] as const;

export type HelpDestinationId = (typeof HELP_DESTINATION_IDS)[number];

/** Why a page is not offered to this user. The message tells the user the true reason instead of hiding it. */
export type HelpUnavailableReason = 'permission' | 'package' | 'branchScope' | 'demo' | 'restaurantStatus';

export type HelpDestinationAvailability =
  | { available: true }
  | { available: false; reason: HelpUnavailableReason };

/* ------------------------------------------------------------------ content */

/**
 * What the user must be ABLE TO DO for the answer to be actionable for them. An unmet need is explained in the
 * answer ("changing this needs ... ask an owner or a manager"); it never hides the explanation itself.
 */
export type HelpNeed =
  | 'menuWrite'
  | 'branchWrite'
  | 'branchCreate'
  | 'branchWhatsapp'
  | 'settingsWrite'
  | 'genericQrWrite'
  | 'tablesWrite'
  | 'promotionsWrite'
  | 'ordersAccept'
  | 'whatsappOrderingPackage'
  | 'menuImportPackage'
  | 'offersPackage'
  | 'promotionsPackage'
  | 'tableOrderingPackage'
  | 'designPackage';

export interface HelpNote {
  tone: 'info' | 'warning';
  text: Localized;
}

export interface HelpActionDef {
  destination: HelpDestinationId;
  /** Overrides the destination's own page name, e.g. "Add a product". */
  label?: Localized;
}

export interface HelpFaqEntry {
  /** Stable id (`<category>.<slug>`); suggestions and follow-ups refer to it. */
  id: string;
  category: HelpCategoryId;
  question: Localized;
  /** Short paragraphs, in order. Plain text only: it is never rendered as HTML. */
  answer: readonly Localized[];
  /** Words a user may type for this question, per language. Matched after normalisation (see `search.ts`). */
  keywords: { en: readonly string[]; ar: readonly string[] };
  /** Buttons that open an existing page. Each one is shown only when this user can open that page. */
  actions?: readonly HelpActionDef[];
  /** Entry ids offered after this answer. */
  followUps?: readonly string[];
  /** What the user must be able to do; unmet needs are explained, see `HelpNeed`. */
  needs?: readonly HelpNeed[];
  /** Extra, situation-specific notes (current settings, scope). May return nothing. */
  notes?: (context: HelpContext) => readonly HelpNote[];
  /** A good first question for pages about these topics; any entry with a list is also a general starter. */
  starterFor?: readonly HelpCategoryId[];
}

export interface HelpCategoryDef {
  id: HelpCategoryId;
  label: Localized;
  description: Localized;
}
