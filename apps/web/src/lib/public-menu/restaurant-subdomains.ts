/**
 * Restaurant hostname boundary. A single left-most slug labels a tenant; nested names,
 * localhost, reserved infrastructure names and unrelated hosts are never restaurant menus.
 * No DNS lookup or user-controlled URL concatenation is performed here.
 */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = new Set([
  'admin', 'api', 'app', 'auth', 'cdn', 'control', 'dashboard', 'demo',
  'kitchen', 'landing', 'login', 'logout', 'mail', 'menu', 'new', 'null', 'platform', 'q',
  'qr', 'restaurant', 'restaurants', 'staff', 'static', 'support', 'test',
  'undefined', 'wayta', 'www',
]);

export function validRestaurantHostSlug(slug: string): boolean {
  return slug.length >= 3 && slug.length <= 40 && SLUG.test(slug) && !RESERVED.has(slug);
}

/** Returns null unless the host is *exactly* one safe restaurant label below baseDomain. */
export function restaurantSlugFromHost(host: string | null, baseDomain: string | undefined): string | null {
  if (!host || !baseDomain || !/^[a-z0-9.-]+$/.test(baseDomain)) return null;
  const hostname = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const base = baseDomain.toLowerCase().replace(/\.$/, '');
  const suffix = `.${base}`;
  if (!hostname.endsWith(suffix)) return null;
  const slug = hostname.slice(0, -suffix.length);
  return validRestaurantHostSlug(slug) ? slug : null;
}

/** Internal request header owned by Next Proxy, never trusted as supplied
 * by a browser. The proxy strips it on every forwarded request and sets it
 * only from the validated incoming Host for the tenant root rewrite. */
export const TENANT_REWRITE_HOST = 'x-wayta-tenant-rewrite-host';

export function publicMenuRequestHost(headers: Pick<Headers, 'get'>, baseDomain: string | undefined): string | null {
  const rewritten = headers.get(TENANT_REWRITE_HOST);
  const slug = restaurantSlugFromHost(rewritten, baseDomain);
  return slug && baseDomain ? slug + '.' + baseDomain.toLowerCase() : headers.get('host');
}

/** The canonical *generic* menu URL; opaque 43-character Table QR URLs never use this. */
export function genericMenuUrl(
  origin: string,
  segment: string,
  baseDomain: string | undefined,
): string {
  if (baseDomain && validRestaurantHostSlug(segment)) {
    return `https://${segment}.${baseDomain.toLowerCase()}/`;
  }
  return `${origin.replace(/\/$/, '')}/q/${encodeURIComponent(segment)}`;
}
