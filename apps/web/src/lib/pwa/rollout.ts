/** Server runtime configuration, never NEXT_PUBLIC or a build-time flag.
 * Invalid or missing configuration fails closed. IDs and slugs are exact,
 * not substring matches or wildcards. Staff shares one apex origin. */
import { validRestaurantHostSlug } from '../public-menu/restaurant-subdomains.ts';

type Mode = 'off' | 'pilot' | 'all';
type Membership = { restaurant: { id: string; status: string; demoExpiresAt?: string | null } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseRollout(mode: string | undefined, ids: string | undefined, slugs: string | undefined) {
  const selected: Mode = mode === 'pilot' || mode === 'all' ? mode : 'off';
  const staff = (ids ?? '').split(',').map(v => v.trim()).filter(Boolean);
  const guest = (slugs ?? '').split(',').map(v => v.trim()).filter(Boolean);
  return {
    mode: selected,
    staff: new Set(staff.every(v => UUID.test(v)) ? staff : []),
    guest: new Set(guest.every(validRestaurantHostSlug) ? guest : []),
  };
}
export function rollout() {
  return parseRollout(process.env.WAYTA_PWA_MODE, process.env.WAYTA_PWA_STAFF_IDS, process.env.WAYTA_PWA_GUEST_SLUGS);
}
export function staffRolloutAvailable(config = rollout()) {
  return config.mode === 'all' || (config.mode === 'pilot' && config.staff.size > 0);
}
export function staffPwaAllowed(memberships: readonly Membership[], config = rollout()) {
  // In pilot require exactly one current membership: no shared staff account
  // straddling pilot and non-pilot workspaces. Keep demo accounts excluded.
  return staffRolloutAvailable(config) && memberships.length > 0 &&
    memberships.every(({ restaurant }) => restaurant.status === 'ACTIVE' && !restaurant.demoExpiresAt) &&
    (config.mode === 'all' || (memberships.length === 1 && config.staff.has(memberships[0].restaurant.id)));
}
export function guestPwaAllowed(slug: string | null, config = rollout()) {
  return !!slug && validRestaurantHostSlug(slug) &&
    (config.mode === 'all' || (config.mode === 'pilot' && config.guest.has(slug)));
}
