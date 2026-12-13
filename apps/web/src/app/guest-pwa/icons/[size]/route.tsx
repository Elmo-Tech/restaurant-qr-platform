import { ImageResponse } from 'next/og';
import { SERVER_API_BASE_URL } from '../../../../lib/api/config';
import { readGuestPwaRestaurant } from '../../../../lib/public-menu/guest-pwa-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const LIMIT = 3_000_000;

// Only the current host's Backend-resolved public logo is eligible. No caller
// URL, no redirects, no SVG/HTML, and a bounded streaming read.
async function readLogo(path: string | null) {
  if (!path || !/^\/media\/[a-zA-Z0-9._/-]+$/.test(path) || path.includes('..') || path.includes('//')) return null;
  try {
    const response = await fetch(new URL(path, new URL(SERVER_API_BASE_URL).origin), {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.toLowerCase();
    if (!response.ok || !type || !['image/png', 'image/jpeg', 'image/webp'].includes(type) ||
        Number(response.headers.get('content-length') || '0') > LIMIT || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > LIMIT) { await reader.cancel(); return null; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return 'data:' + type + ';base64,' + Buffer.concat(chunks).toString('base64');
  } catch { return null; }
}

export async function GET(request: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  if (size !== '192' && size !== '512') return new Response(null, { status: 404 });
  const restaurant = await readGuestPwaRestaurant(request.headers.get('host'));
  if (!restaurant) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const pixels = Number(size);
  const logo = await readLogo(restaurant.logoPath);
  const initials = restaurant.slug.split('-').slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const make = (src: string | null) => new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FBF6EE', color: '#12100E', fontSize: pixels * 0.32, fontWeight: 700 }}>
      {src ? <img alt="" src={src} width={pixels * 0.55} height={pixels * 0.55} style={{ objectFit: 'contain' }} /> : initials}
    </div>,
    { width: pixels, height: pixels, headers: { 'Cache-Control': 'no-store' } },
  );
  // ImageResponse renders lazily; malformed uploads must not break install.
  try {
    const image = make(logo);
    return new Response(await image.arrayBuffer(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
  } catch {
    const image = make(null);
    return new Response(await image.arrayBuffer(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } });
  }
}
