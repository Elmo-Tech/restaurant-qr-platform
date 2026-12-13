/* Only tenant-root documents; no cached pricing, cart, token, API or writes.
 * Staff is served on a different origin and never registers this worker. */
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin !== self.location.origin || url.pathname !== '/') return;
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Menu unavailable</title><style>body{margin:24px;font:16px/1.6 system-ui;color:#12100e;background:#fbf6ee}main{max-width:480px;margin:10vh auto}a{display:inline-flex;align-items:center;min-height:44px}</style></head><body><main><h1>Connection unavailable</h1><p>Reconnect to see current menu and prices.</p><div lang="ar" dir="rtl"><h2>الاتصال غير متاح</h2><p>أعد الاتصال لعرض المنيو والأسعار الحالية.</p></div><a href="/">Retry / إعادة المحاولة</a></main></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  )));
});
