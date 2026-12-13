import { ImageResponse } from 'next/og';

// Same cloche artwork and palette as app/apple-icon.tsx; centered inside
// the maskable safe zone, with a full-bleed brand background.
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  if (size !== '192' && size !== '512') return new Response(null, { status: 404 });
  const pixels = Number(size);
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F5A524' }}>
      <svg width={pixels * 0.60} height={pixels * 0.42} viewBox="2 14 96 67">
        <path d="M12 66 A38 38 0 0 1 88 66 Z" fill="#1C1205" />
        <rect x="4" y="70" width="92" height="9" rx="4.5" fill="#FBF6EE" />
        <circle cx="50" cy="22" r="6" fill="#1C1205" />
        <circle cx="40" cy="45" r="3.6" fill="#F5A524" />
        <circle cx="60" cy="45" r="3.6" fill="#F5A524" />
        <path d="M37 54 Q50 63 63 54" fill="none" stroke="#F5A524" strokeWidth="5" strokeLinecap="round" />
      </svg>
    </div>,
    { width: pixels, height: pixels, headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
}
