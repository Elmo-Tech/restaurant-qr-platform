import { redirect } from 'next/navigation';
import { getAuthSessionState } from '../../../../../lib/auth/session';
import { getStaffI18n } from '../../../../../lib/i18n/server';
import {
  canManageMenu,
  canViewMenu,
  hasMenuManagePermission,
} from '../../../../../lib/menu/capabilities';
import { usesMenuImport, usesOffers } from '../../../../../lib/entitlements/access';
import { canOpenPromotions } from '../../../../../lib/promotions/capabilities';
import { Alert } from '../../../../../components/ui/Alert';
import { MenuWorkspace } from './MenuWorkspace';

interface MenuManagementPageProps {
  params: Promise<{ restaurantId: string }>;
}

/**
 * `/staff/restaurants/[restaurantId]/menu` (Batch H, Section 3). Mirrors the
 * Restaurant landing page's exact session/Membership/operational-status
 * checks, then additionally requires `menu.view` (UX only -- every real
 * Menu/Category/Product request still goes through its own
 * `PermissionGuard`-protected Backend route independently). Safe,
 * server-validated context is passed into the Client Component workspace;
 * the workspace itself never re-derives authorization, only capability UX
 * hints (Section 5).
 *
 * Phase 6A-4: the menu context in the URL (`?menu=&category=&q=&status=&availability=`, see
 * `lib/menu/menu-context-url.ts`) is NOT read here. The workspace reads it on the client (`useSearchParams`) because
 * it rewrites the address bar with `history.replaceState` as the user works: a server prop would be frozen at the
 * URL of the original request, and the browser's Back button would restore that stale copy instead of the context
 * the user left. It is an entry hint only and is validated against the API's own Menus and Categories.
 */
export default async function MenuManagementPage({ params }: MenuManagementPageProps) {
  const { restaurantId } = await params;
  const { t } = await getStaffI18n();
  const sessionState = await getAuthSessionState();

  if (sessionState.status === 'unauthenticated') {
    redirect('/login');
  }

  if (sessionState.status === 'error') {
    return <Alert variant="error">{sessionState.message}</Alert>;
  }

  const membership = sessionState.context.memberships.find(
    (candidate) => candidate.restaurant.id === restaurantId,
  );

  if (!membership) {
    return <Alert variant="error">{t('guard.restaurantNotFound')}</Alert>;
  }

  if (membership.restaurant.status !== 'ACTIVE') {
    return (
      <Alert variant="error">
        {t('guard.notOperational', {
          state: t(
            membership.restaurant.status === 'SUSPENDED' ? 'guard.state.suspended' : 'guard.state.inactive',
          ),
        })}
      </Alert>
    );
  }

  if (!canViewMenu(membership)) {
    return (
      <Alert variant="error">{t('guard.noPermission.menu')}</Alert>
    );
  }

  return (
    <MenuWorkspace
      restaurantId={restaurantId}
      restaurantName={membership.restaurant.name}
      currencyCode={membership.restaurant.currencyCode}
      canManage={canManageMenu(membership)}
      canImportMenu={usesMenuImport(membership) && !membership.restaurant.demoExpiresAt}
      offersEnabled={usesOffers(membership)}
      promotionsEnabled={canOpenPromotions(membership)}
      hasMenuManagePermission={hasMenuManagePermission(membership)}
    />
  );
}
