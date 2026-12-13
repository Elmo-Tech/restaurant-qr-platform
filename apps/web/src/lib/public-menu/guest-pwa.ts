import { restaurantSlugFromHost, validRestaurantHostSlug } from './restaurant-subdomains.ts';

export const GUEST_MANIFEST = '/guest-pwa/manifest.webmanifest';
export const GUEST_WORKER = '/guest-pwa-sw.js';

export function guestPwaMode(input: {
  host: string | null; base: string | undefined; shareCode: string | null;
  qrType: 'GENERIC' | 'TABLE'; preview: boolean; enabled: boolean;
}): { kind: 'install' } | { kind: 'link'; href: string } | null {
  const { host, base, shareCode, qrType, preview } = input;
  if (!input.enabled || preview || !base || !/^[a-z0-9.-]+$/.test(base) || !shareCode || !validRestaurantHostSlug(shareCode)) return null;
  if (qrType === 'GENERIC') {
    return restaurantSlugFromHost(host, base) === shareCode ? { kind: 'install' } : null;
  }
  // A Table QR never becomes a launch URL. Only the established generic
  // public restaurant hostname is offered, without cart or session context.
  return { kind: 'link', href: 'https://' + shareCode + '.' + base + '/' };
}

export function guestManifest(name: string, lang: string) {
  return {
    id: '/', name, short_name: [...name].slice(0, 24).join(''),
    lang: lang === 'ar' ? 'ar' : 'en', dir: lang === 'ar' ? 'rtl' : 'ltr',
    start_url: '/', scope: '/', display: 'standalone',
    background_color: '#ffffff', theme_color: '#12100E',
    icons: [
      { src: '/guest-pwa/icons/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/guest-pwa/icons/512', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
}
