import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { restaurantSlugFromHost, TENANT_REWRITE_HOST } from './lib/public-menu/restaurant-subdomains';
import { guestPwaAllowed, staffRolloutAvailable } from './lib/pwa/rollout';
import { RETIRE_WORKER } from './lib/pwa/retire-worker';

function retireWorker() {
  return new NextResponse(RETIRE_WORKER, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store, must-revalidate' } });
}

/**
 * Next.js 16 Proxy: preserve the public landing and Staff on the apex while
 * rendering the existing (themed, SSR) /q/[publicCode] Guest UI at restaurant /.
 * Host matching is constrained to one validated subdomain. No direct DB/API
 * access here; the existing public QR resolver remains the only tenant lookup.
 */
export function proxy(request: NextRequest) {
  const baseDomain = process.env.RESTAURANT_BASE_DOMAIN;
  const slug = restaurantSlugFromHost(request.headers.get('host'), baseDomain);
  const host = (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const staffHost = !slug && (!baseDomain || !host.endsWith(`.${baseDomain.toLowerCase()}`));
  const guestPwaPath = request.nextUrl.pathname;
  const forwarded = new Headers(request.headers);
  forwarded.delete(TENANT_REWRITE_HOST);
  // Never let a client choose a tenant through an internal rewrite header.
  const next = () => request.headers.has(TENANT_REWRITE_HOST)
    ? NextResponse.next({ request: { headers: forwarded } }) : NextResponse.next();
  if (guestPwaPath === '/guest-pwa-sw.js') {
    return guestPwaAllowed(slug) ? next() : retireWorker();
  }
  if (guestPwaPath === '/guest-pwa/manifest.webmanifest' || /^\/guest-pwa\/icons\/(192|512)$/.test(guestPwaPath)) {
    return guestPwaAllowed(slug) ? next() : new NextResponse('Not Found', { status: 404 });
  }
  if (guestPwaPath === '/staff-pwa-sw.js') {
    return staffHost && staffRolloutAvailable() ? next() : retireWorker();
  }
  if (guestPwaPath === '/staff-pwa/manifest.webmanifest' || /^\/staff-pwa\/icons\/(192|512)$/.test(guestPwaPath)) {
    return staffHost && staffRolloutAvailable() ? next() : new NextResponse('Not Found', { status: 404 });
  }
  if (!baseDomain) return next(); // Dev/legacy deployments remain unchanged.
  if (!slug) {
    // A reserved, nested or malformed subdomain must not accidentally render
    // Staff or marketing content if its traffic reaches the Guest container.
    const host = (request.headers.get('host') ?? '').toLowerCase().replace(/:\d+$/, '');
    if (host.endsWith(`.${baseDomain}`)) return new NextResponse('Not Found', { status: 404 });
    return next();
  }

  const { pathname } = request.nextUrl;
  if (pathname === '/') {
    const rewritten = request.nextUrl.clone();
    rewritten.pathname = `/q/${slug}`;
    // The internal rewrite URL may normalize Host to the local Next server.
    // Preserve only the canonical host already validated against the incoming Host.
    forwarded.set(TENANT_REWRITE_HOST, slug + '.' + baseDomain.toLowerCase());
    return NextResponse.rewrite(rewritten, { request: { headers: forwarded } });
  }

  // Assets and guest API requests must retain the visitor's host. The gateway
  // serves API/media/socket paths and the backend enforces the QR->host tenant.
  if (
    pathname === '/share-card' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/api/v1/') ||
    pathname.startsWith('/media/') ||
    pathname.startsWith('/socket.io/') ||
    pathname === '/favicon.ico'
  ) return next();

  // A restaurant hostname is never a Staff login, Platform page or an
  // arbitrary /q/{otherTenantQr} host. Keep those routes on the apex.
  const apex = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, `https://${baseDomain}`);
  return NextResponse.redirect(apex);
}
