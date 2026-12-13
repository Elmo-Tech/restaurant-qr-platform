import { readGuestPwaRestaurant } from '../../../lib/public-menu/guest-pwa-server';
import { guestManifest } from '../../../lib/public-menu/guest-pwa';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const restaurant = await readGuestPwaRestaurant(request.headers.get('host'));
  if (!restaurant) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return Response.json(guestManifest(restaurant.name, restaurant.locale), {
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
