import { redirect } from 'next/navigation';
import { getAuthSessionState } from '../../../../../../lib/auth/session';
import { getStaffI18n } from '../../../../../../lib/i18n/server';
import { canEditBranchWhatsapp, canViewBranches } from '../../../../../../lib/branches/capabilities';
import { canManageLanguages, canViewRestaurantSettings } from '../../../../../../lib/settings/capabilities';
import { Alert } from '../../../../../../components/ui/Alert';
import { WhatsappManagementWorkspace } from './WhatsappManagementWorkspace';

/**
 * `/staff/restaurants/[restaurantId]/settings/whatsapp`: where each Branch's WhatsApp orders go (routing) and whether the
 * Platform can verify they arrived (verified tracking), in one place. Same session / Membership / operational-status
 * checks as the sibling Settings pages, then `restaurant.view`. Every capability below is UX only: each action goes
 * through the existing endpoint whose own guards (permission, all-branches scope, tenant, CSRF, entitlement) decide.
 */
export default async function WhatsappManagementPage({ params }: {
  params: Promise<{ restaurantId: string }>;
}) {
  const { restaurantId } = await params;
  const [session, { t }] = await Promise.all([getAuthSessionState(), getStaffI18n()]);
  if (session.status === 'unauthenticated') redirect('/login');
  if (session.status === 'error') return <Alert variant="error">{session.message}</Alert>;
  const member = session.context.memberships.find((candidate) => candidate.restaurant.id === restaurantId);
  if (!member) return <Alert variant="error">{t('guard.restaurantNotFound')}</Alert>;
  if (member.restaurant.status !== 'ACTIVE') {
    return (
      <Alert variant="error">
        {t('guard.notOperational', {
          state: t(member.restaurant.status === 'SUSPENDED' ? 'guard.state.suspended' : 'guard.state.inactive'),
        })}
      </Alert>
    );
  }
  if (!canViewRestaurantSettings(member)) return <Alert variant="error">{t('guard.noPermission.settings')}</Alert>;

  const access = {
    entitled: member.restaurant.features.WHATSAPP_ORDERING,
    canViewBranches: canViewBranches(member),
    canManageRestaurant: canManageLanguages(member),
    canEditBranchNumbers: canEditBranchWhatsapp(member),
    canReadConnection: member.allBranches && canViewRestaurantSettings(member),
  };

  return (
    // Keyed by Restaurant and by every permission bit: a different Restaurant, or a Membership whose authority changed
    // (delivered by `router.refresh()` or a navigation), starts from an empty client state, so no Branch or connection
    // data read under the old tenant or authority survives and no late answer can be applied to the new one.
    <WhatsappManagementWorkspace
      key={`${restaurantId}:${Object.values(access).map((flag) => (flag ? 1 : 0)).join('')}`}
      restaurantId={restaurantId}
      initialPrimary={member.restaurant.contact.whatsapp ?? null}
      initialOrderingEnabled={member.restaurant.whatsappOrderingEnabled}
      {...access}
    />
  );
}
