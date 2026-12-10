'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import type { RestaurantStatus } from '../../lib/auth/types';
import { RestaurantSidebar, type PackageHides, type StaffSection } from './RestaurantSidebar';
import { StaffTopbar } from './StaffTopbar';
import { DemoBanner } from './DemoBanner';
import { MobileNavigation } from './MobileNavigation';
import { Breadcrumbs } from './Breadcrumbs';
import { useStaffI18n } from '../../lib/i18n/client';
import { isMenuOwnedSettingsPath, resolveStaffSection } from '../../lib/staff/staff-sections';
import { GuestMenuLinkProvider } from '../menu/GuestMenuLink';
import { GuestMenuFab } from '../menu/GuestMenuFab';
import { HelpAssistantProvider, HelpHeaderEntry } from '../help/HelpAssistant';
import { hasStickyMobileActions } from '../../lib/help/page-context';
import type { HelpAccess } from '../../lib/help/types';

interface StaffShellProps {
  restaurantId: string;
  restaurantName: string;
  restaurantStatus: RestaurantStatus;
  restaurantLogoUrl: string | null;
  userEmail: string;
  canViewMenu: boolean;
  canOpenPromotions?: boolean;
  canViewTables: boolean;
  canViewOrders: boolean;
  packageHides?: PackageHides;
  canViewKitchen: boolean;
  canViewStaff: boolean;
  canViewRestaurantSettings: boolean;
  canViewSubscription?: boolean;
  /** Set only for a temporary demo restaurant (DEC-060): when it ends. */
  demoExpiresAt?: string | null;
  /** F2: what this Membership can do, for the help assistant's context-aware answers (`buildHelpAccess`). */
  helpAccess: HelpAccess;
  children: ReactNode;
}

/**
 * Restaurant workspace shell (UX-1, Section 3): sidebar + top bar + content
 * geometry shared by every `/staff/restaurants/[restaurantId]/...` page.
 * The one Client Component boundary needed for pathname-aware active
 * navigation/breadcrumbs and the mobile app-style navigation (Section
 * 16 permits this narrowly) -- `children` is whatever Server Component page
 * the route already renders, completely unmodified.
 */
export function StaffShell({
  restaurantId,
  restaurantName,
  restaurantStatus,
  restaurantLogoUrl,
  userEmail,
  canViewMenu,
  canOpenPromotions = false,
  canViewTables,
  canViewOrders,
  packageHides,
  canViewKitchen,
  canViewStaff,
  canViewRestaurantSettings,
  canViewSubscription = false,
  demoExpiresAt = null,
  helpAccess,
  children,
}: StaffShellProps) {
  const pathname = usePathname();
  const { t } = useStaffI18n();
  // Raw restaurant id here (the mobile nav compares its encoded href); unchanged behavior.
  const base = `/staff/restaurants/${restaurantId}`;
  // Sidebar, breadcrumbs and mobile nav share one resolver (lib/staff/staff-sections.ts),
  // including the Menu-owned routes that still live under /settings.
  const section: StaffSection = resolveStaffSection(pathname, base);
  const hubPath = `${base}/menu/overview`;
  const guestPath = `${base}/menu/guest-experience`;
  const menuRoot = `${base}/menu`;
  const menuSettingPath = (part: string) => `${base}/settings/${part}`;
  const isAtOrUnder = (root: string) => pathname === root || pathname.startsWith(`${root}/`);
  const isGuestSetting = ['announcements', 'suggestions'].some(part => isAtOrUnder(menuSettingPath(part)));
  const isMenuSetting = isMenuOwnedSettingsPath(pathname, base);

  const menuCrumbs = [{ label: restaurantName, href: base }, { label: t('menuHub.title'), href: hubPath }];
  const menuContentCrumbs = [...menuCrumbs, { label: t('menuHub.menus'), href: menuRoot }];

  // Match the *actual* route hierarchy, not only the nearest sidebar category:
  // Hub > Menus & Products > Import / Modifier Library / Product editor.
  const breadcrumbItems = pathname === `${base}/setup`
    ? [{ label: restaurantName, href: base }, { label: t('setup.title') }]
    : pathname === `${base}/setup-preview`
      ? [{ label: restaurantName, href: base }, { label: t('setup.preview.pageTitle') }]
      : isMenuSetting
    ? [...menuCrumbs,
        ...(isGuestSetting ? [{ label: t('menuHub.guest'), href: guestPath }] : []),
        { label: isAtOrUnder(menuSettingPath('announcements')) ? t('menuHub.announcements')
          : isAtOrUnder(menuSettingPath('suggestions')) ? t('menuHub.suggestions')
          : isAtOrUnder(menuSettingPath('design')) ? t('menuHub.design') : t('menuHub.share') }]
    : section === 'menu'
      ? pathname === hubPath ? menuCrumbs
        : pathname === guestPath ? [...menuCrumbs, { label: t('menuHub.guest') }]
        : pathname === menuRoot ? [...menuCrumbs, { label: t('menuHub.menus') }]
        : isAtOrUnder(`${menuRoot}/promotions`) ? [...menuCrumbs, { label: t('promotions.title') }]
        : isAtOrUnder(`${menuRoot}/modifier-presets`) ? [...menuContentCrumbs, { label: t('menu.section.library') }]
        : isAtOrUnder(`${menuRoot}/import`) ? [...menuContentCrumbs, { label: t('import.title') }]
        : isAtOrUnder(`${menuRoot}/products`) ? [...menuContentCrumbs,
            { label: pathname.endsWith('/new') ? t('product.createTitle') : t('menuHub.productEditor') }]
        : [...menuContentCrumbs]
      : section === 'settings'
        ? [
            { label: restaurantName, href: base },
            ...(pathname === `${base}/settings/overview` || pathname === `${base}/settings`
              ? [{ label: t('settingsHub.title') }]
              : [
                  { label: t('settingsHub.title'), href: `${base}/settings/overview` },
                  ...(isAtOrUnder(menuSettingPath('hours')) || isAtOrUnder(menuSettingPath('delivery'))
                    ? [{ label: t('settingsHub.branches'), href: `${base}/settings/branches` }]
                    : []),
                  { label: isAtOrUnder(menuSettingPath('ordering')) ? t('settingsHub.ordering')
                    : isAtOrUnder(menuSettingPath('delivery')) ? t('settingsHub.delivery')
                    : isAtOrUnder(menuSettingPath('hours')) ? t('settingsHub.hours')
                    : isAtOrUnder(menuSettingPath('branches')) ? t('settingsHub.branches')
                    : isAtOrUnder(menuSettingPath('whatsapp')) ? t('waMgmt.title')
                    : isAtOrUnder(menuSettingPath('languages')) ? t('settingsHub.languages')
                    : t('settingsHub.profile') },
                ]),
          ]
        : [
            { label: restaurantName, href: base },
            { label: section === 'tables' ? t('nav.tables') : section === 'orders' ? t('nav.orders')
              : section === 'kitchen' ? t('nav.kitchen') : section === 'staff' ? t('nav.staff')
              : section === 'account' ? t('account.title') : section === 'subscription'
                ? t('nav.subscription') : t('nav.dashboard') },
          ];

  return (
    // `overflow-x-clip`: nothing inside the shell (a wide row, an off-screen element) may ever
    // make the page scroll sideways. The content column itself is `min-w-0 flex-1`, so it can
    // only ever take the width left beside the sidebar.
    <GuestMenuLinkProvider restaurantId={restaurantId}>
    <HelpAssistantProvider restaurantId={restaurantId} access={helpAccess}>
    <div className="flex min-h-screen w-full max-w-full overflow-x-clip bg-background">
      <RestaurantSidebar
        restaurantId={restaurantId}
        restaurantName={restaurantName}
        restaurantStatus={restaurantStatus}
        restaurantLogoUrl={restaurantLogoUrl}
        currentSection={section}
        canViewMenu={canViewMenu || canOpenPromotions}
        canViewTables={canViewTables}
        canViewOrders={canViewOrders}
        packageHides={packageHides}
        canViewKitchen={canViewKitchen}
        canViewStaff={canViewStaff}
        canViewRestaurantSettings={canViewRestaurantSettings}
        canViewSubscription={canViewSubscription}
        user={{
          email: userEmail,
          accountHref: `/staff/restaurants/${restaurantId}/account`,
          isAccountActive: section === 'account',
        }}
      />

      <div className="flex min-w-0 max-w-full flex-1 flex-col">
        {demoExpiresAt ? <DemoBanner expiresAt={demoExpiresAt} /> : null}
        <StaffTopbar
          restaurantName={restaurantName}
          restaurantLogoUrl={restaurantLogoUrl}
          currentPageLabel={breadcrumbItems[breadcrumbItems.length - 1].label}
          breadcrumb={<Breadcrumbs items={breadcrumbItems} />}
          // Phones: pages with their own sticky action bar get the help entry here instead of the floating button.
          endSlot={hasStickyMobileActions(pathname, base) ? <HelpHeaderEntry /> : null}
        />
        {/* UX-2 geometry fix: no `mx-auto` -- centering a capped max-width
            inside the space that already sits to the right of a persistent
            Sidebar pushes content away from the Sidebar into a large empty
            left gutter on wide viewports. Left-anchored with a generous
            (not huge) max-width instead: content starts right after the
            page gutter, and only stops growing on very large monitors. */}
        <main className="w-full min-w-0 max-w-[1600px] flex-1 px-4 pt-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-6 lg:px-10 lg:pb-6">
          {children}
        </main>
        <MobileNavigation
          restaurantId={restaurantId}
          restaurantName={restaurantName}
          restaurantLogoUrl={restaurantLogoUrl}
          userEmail={userEmail}
          access={{
            canViewMenu: canViewMenu || canOpenPromotions,
            canViewOrders,
            canViewTables,
            canViewKitchen,
            canViewStaff,
            canViewRestaurantSettings,
            canViewSubscription,
            packageHides,
          }}
        />
      </div>
      <GuestMenuFab restaurantId={restaurantId} />
    </div>
    </HelpAssistantProvider>
    </GuestMenuLinkProvider>
  );
}
