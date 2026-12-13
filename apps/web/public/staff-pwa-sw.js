/* Staff-only navigation fallback. No Cache Storage, IndexedDB, background
 * sync, API interception, mutation replay, forced activation or reload. */
const OFFLINE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>WAYTA - Connection unavailable</title><style>body{margin:0;padding:24px;background:#f7f8fa;color:#171a1f;font:16px/1.6 system-ui,sans-serif}main{max-width:480px;margin:10vh auto;background:white;border:1px solid #e2e5ea;border-radius:14px;padding:24px}a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;background:#bf5700;color:white;border-radius:8px;text-decoration:none}</style></head><body><main><h1>WAYTA</h1><h2>Connection unavailable</h2><p>Live restaurant data is unavailable. Reconnect and retry. If an action was interrupted, verify its status before repeating it.</p><div lang="ar" dir="rtl"><h2>الاتصال غير متاح</h2><p>بيانات المطعم المباشرة غير متاحة. أعد الاتصال وحاول مرة أخرى. تحقق من نتيجة أي عملية منقطعة قبل تكرارها.</p></div><a href="">Retry / إعادة المحاولة</a></main></body></html>';

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Scope "/staff" is a prefix; enforce an actual path boundary here.
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin !== self.location.origin ||
      !(url.pathname === '/staff' || url.pathname.startsWith('/staff/'))) return;

  // Forward genuine server responses, including redirects and errors.
  // Only a rejected network request receives the generic offline document.
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(OFFLINE, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  })));
});
