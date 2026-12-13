import { getPublicMenu } from './api';
import { restaurantSlugFromHost } from './restaurant-subdomains';
import { seoText } from './restaurant-seo';
import { guestPwaAllowed } from '../pwa/rollout';

export async function readGuestPwaRestaurant(host: string | null) {
  const slug = restaurantSlugFromHost(host, process.env.RESTAURANT_BASE_DOMAIN);
  if (!slug || !guestPwaAllowed(slug)) return null;
  const result = await getPublicMenu(slug, undefined);
  if (result.outcome !== 'found' || result.data.context.qrType !== 'GENERIC' ||
      result.data.context.restaurant.shareCode !== slug) return null;
  const restaurant = result.data.context.restaurant;
  const name = seoText(restaurant.name, 90);
  if (!name) return null;
  return { name, slug, locale: result.data.locale.resolved, logoPath: restaurant.logoAssetPath };
}
