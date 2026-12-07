/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
// Compile every real route the suite visits (Menu workspace, create and edit editors, a guarded route) before the
// per-test timeout starts: the first webpack compile of each is slow.
const { createStub, pid, RESTAURANT_ID } = require('./stub-api.cjs');

module.exports = async function warmUp() {
  const stub = createStub();
  await stub.listen(Number(process.env.K2_API_PORT));
  try {
    for (const suffix of ['/menu', '/menu/products/new', `/menu/products/${pid(1)}`, '/menu/import']) {
      const started = Date.now();
      const response = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}${suffix}`, {
        signal: AbortSignal.timeout(600_000), redirect: 'manual',
      });
      await response.text();
      console.log(`M0 route ${suffix} compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
    }
  } finally {
    await stub.close();
  }
};
