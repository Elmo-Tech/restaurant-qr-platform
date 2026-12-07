/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
// Compile the real routes the suite visits before the per-test timeout starts: the first webpack compile of each is slow.
const { createStub, RESTAURANT_ID } = require('../menu-m0/stub-api.cjs');

module.exports = async function warmUp() {
  const stub = createStub();
  await stub.listen(Number(process.env.K2_API_PORT));
  try {
    for (const suffix of ['/menu', '/menu/products/new', '/subscription', '/settings/branches', '/settings/profile', '/settings/ordering']) {
      const started = Date.now();
      const response = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}${suffix}`, {
        signal: AbortSignal.timeout(600_000), redirect: 'manual',
      });
      await response.text();
      console.log(`F2 route ${suffix} compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
    }
  } finally {
    await stub.close();
  }
};
