import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const bottom = read('../../components/staff/MobileNavigation.tsx');
const shell = read('../../components/staff/StaffShell.tsx');
const sidebar = read('../../components/staff/RestaurantSidebar.tsx');
const layout = read('../../app/staff/restaurants/[restaurantId]/layout.tsx');
const topbar = read('../../components/staff/StaffTopbar.tsx');
const copy = read('../i18n/messages/common.ts');
const sections = read('./staff-sections.ts');
const mobileNav = read('./mobile-navigation.ts');

test('dock links, More actions and mobile shell have working focus semantics', () => {
  assert.match(bottom, /<nav aria-label=/);
  assert.match(bottom, /aria-current=\{active \? 'page'/);
  assert.match(bottom, /aria-haspopup="dialog"/);
  assert.match(bottom, /window\.visualViewport/);
  assert.match(bottom, /keyboardVisible \? ' hidden'/);
  assert.match(bottom, /role="dialog" aria-modal="true"/);
  assert.match(bottom, /closeButtonRef\.current\?\.focus/);
  assert.match(bottom, /event\.key === 'Escape'/);
  assert.match(bottom, /focusableSelector/);
  assert.match(bottom, /<StaffLanguageSwitcher\/>/);
  assert.match(bottom, /<LogoutButton\/>/);
  assert.match(bottom, /onClick=\{\(\) => setMoreOpen\(false\)\}/);
});

test('shell reserves phone bottom safe area; desktop sidebar stays intact', () => {
  assert.match(shell, /<MobileNavigation/);
  assert.match(shell, /pb-\[calc\(7rem\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(shell, /lg:pb-6/);
  assert.match(sidebar, /hidden w-64 flex-shrink-0 lg:sticky lg:top-0 lg:flex/);
  assert.match(sidebar, /lg:h-screen lg:h-dvh lg:self-start/);
  assert.match(sidebar, /min-h-0 flex-1 overflow-y-auto/);
  assert.match(sections, /MENU_OWNED_SETTINGS_SLUGS = \['design', 'announcements', 'suggestions', 'guest-qr'\]/);
  assert.match(shell, /resolveStaffSection\(pathname, base\)/);
  assert.match(shell, /isMenuOwnedSettingsPath\(pathname, base\)/);
  assert.match(mobileNav, /resolveStaffSection\(pathname, base\) === item\.key/);
  assert.doesNotMatch(shell, /function resolveSection/);
  assert.doesNotMatch(sidebar, /isMobileOpen/);
  assert.match(bottom, /lg:hidden print:hidden/);
  assert.match(topbar, /lg:block/);
  assert.doesNotMatch(topbar, /IconHamburger/);
});

test('entitlements and membership permissions still come from authenticated layout', () => {
  assert.match(layout, /canViewKitchen\(membership\)/);
  assert.match(layout, /usesTableOrdering\(membership\)/);
  assert.match(layout, /receivesDashboardOrders\(membership\)/);
  assert.match(shell, /packageHides,/);
  assert.match(shell, /canViewSubscription,/);
  assert.match(shell, /canViewStaff,/);
  assert.match(bottom, /buildMobileNavigation\(restaurantId, access\)/);
  assert.match(copy, /'mobileNav\.more':/);
});


test('menu import approval stays above the mobile dock and safe area', () => {
  const review = read('../../app/staff/restaurants/[restaurantId]/menu/import/ImportReview.tsx');
  // Phase 6A-8 added a height cap and tighter padding to the same class list; the dock offset, safe area and layer stay.
  const footer = review.match(/id="import-footer"\s+className="([^"]+)"/)?.[1] ?? '';
  for (const token of ['sticky', 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))]', 'z-10', 'lg:bottom-3']) {
    assert.ok(footer.split(/\s+/).includes(token), `the import footer keeps ${token}`);
  }
});
