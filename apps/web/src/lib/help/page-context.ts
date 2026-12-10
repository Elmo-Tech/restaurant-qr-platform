import type { HelpPageContext } from './types.ts';

interface PageRule {
  /** A path (relative to the Restaurant workspace) that the rule owns, together with everything below it. */
  root: string;
  /** `true`: only this exact path. */
  exact?: boolean;
  page: HelpPageContext;
}

/**
 * Which Staff page the user is on, in the assistant's terms: a heading for the "you are here" line and the
 * categories that page is about (they rank the suggested questions). The most specific rule comes first.
 * Presentation only: it never decides what the user may open (see `destinations.ts`).
 */
const RULES: readonly PageRule[] = [
  { root: '/menu/products', page: { labelKey: 'menuHub.productEditor', topics: ['products', 'menu'] } },
  { root: '/menu/modifier-presets', page: { labelKey: 'menu.section.library', topics: ['products', 'menu'] } },
  { root: '/menu/import', page: { labelKey: 'import.title', topics: ['products', 'menu'] } },
  { root: '/menu/offers', page: { labelKey: 'offers.title', topics: ['menu', 'products'] } },
  { root: '/menu/promotions', page: { labelKey: 'promotions.title', topics: ['menu', 'products'] } },
  { root: '/menu/guest-experience', page: { labelKey: 'menuHub.guest', topics: ['design', 'menu'] } },
  { root: '/menu/overview', page: { labelKey: 'menuHub.title', topics: ['menu', 'products'] } },
  { root: '/menu', page: { labelKey: 'menuHub.menus', topics: ['menu', 'products'] } },
  { root: '/settings/design', page: { labelKey: 'menuHub.design', topics: ['design'] } },
  { root: '/settings/announcements', page: { labelKey: 'menuHub.announcements', topics: ['design', 'menu'] } },
  { root: '/settings/suggestions', page: { labelKey: 'menuHub.suggestions', topics: ['design', 'products'] } },
  { root: '/settings/guest-qr', page: { labelKey: 'menuHub.share', topics: ['qr', 'design'] } },
  { root: '/settings/whatsapp', page: { labelKey: 'waMgmt.title', topics: ['whatsapp', 'branches'] } },
  { root: '/settings/branches', page: { labelKey: 'settingsHub.branches', topics: ['branches', 'whatsapp'] } },
  { root: '/settings/hours', page: { labelKey: 'settingsHub.hours', topics: ['branches', 'orders'] } },
  { root: '/settings/delivery', page: { labelKey: 'settingsHub.delivery', topics: ['branches', 'orders'] } },
  { root: '/settings/ordering', page: { labelKey: 'settingsHub.ordering', topics: ['whatsapp', 'orders'] } },
  { root: '/settings/profile', page: { labelKey: 'settingsHub.profile', topics: ['whatsapp', 'qr'] } },
  { root: '/settings/languages', page: { labelKey: 'settingsHub.languages', topics: ['menu', 'products'] } },
  { root: '/settings', page: { labelKey: 'nav.settings', topics: ['branches', 'whatsapp'] } },
  { root: '/tables', page: { labelKey: 'tables.title', topics: ['qr', 'orders'] } },
  { root: '/orders', page: { labelKey: 'nav.orders', topics: ['orders', 'whatsapp'] } },
  { root: '/kitchen', page: { labelKey: 'nav.kitchen', topics: ['orders'] } },
  { root: '/subscription', exact: true, page: { labelKey: 'nav.subscription', topics: ['subscription'] } },
  { root: '/staff', page: { labelKey: 'nav.staff', topics: [] } },
  { root: '/account', exact: true, page: { labelKey: 'account.link', topics: [] } },
];

const DASHBOARD: HelpPageContext = { labelKey: 'nav.dashboard', topics: ['orders', 'whatsapp'] };
const UNKNOWN: HelpPageContext = { labelKey: null, topics: [] };

/** `basePath` is the Restaurant workspace root, e.g. `/staff/restaurants/<id>` (as `StaffShell` already builds it). */
export function resolveHelpPage(pathname: string, basePath: string): HelpPageContext {
  if (pathname === basePath || pathname === `${basePath}/`) return DASHBOARD;
  if (!pathname.startsWith(`${basePath}/`)) return UNKNOWN;
  const relative = pathname.slice(basePath.length).replace(/\/+$/, '');
  for (const rule of RULES) {
    if (relative === rule.root || (!rule.exact && relative.startsWith(`${rule.root}/`))) return rule.page;
  }
  return UNKNOWN;
}

/**
 * Pages whose mobile layout carries its own sticky action bar (Menu import review, the Product editor's save
 * bar, the Kitchen ticket actions). The floating launcher would sit on top of those actions, so on a phone the
 * same entry is offered in the page header instead -- the same trade the Guest-menu button already makes.
 */
export function hasStickyMobileActions(pathname: string, basePath: string): boolean {
  const inside = (root: string) => pathname === `${basePath}${root}` || pathname.startsWith(`${basePath}${root}/`);
  return inside('/menu/import') || inside('/menu/products') || inside('/kitchen');
}
