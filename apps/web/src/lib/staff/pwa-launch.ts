/** A manifest shortcut is navigation intent, not an authorization grant.
 * No arbitrary return URL, persisted tenant identity or automatic write. */
export type PwaTarget = 'orders' | 'kitchen' | null;

export function parsePwaTarget(value: unknown): PwaTarget {
  return value === 'orders' || value === 'kitchen' ? value : null;
}

export function staffLaunchHref(
  restaurantId: string,
  target: PwaTarget,
  access: { active: boolean; orders: boolean; kitchen: boolean },
): string {
  const base = '/staff/restaurants/' + encodeURIComponent(restaurantId);
  if (access.active && target === 'orders' && access.orders) return base + '/orders';
  if (access.active && target === 'kitchen' && access.kitchen) return base + '/kitchen';
  return base;
}

export function blockStaffOfflineWrite(pathname: string, method: string, online: boolean): boolean {
  return online === false && method !== 'GET' &&
    (pathname === '/staff' || pathname.startsWith('/staff/'));
}
