/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
// Compile the routes once before any test timeout starts (first webpack compile is slow).
const path = require('node:path');
const { createStub } = require(path.resolve(__dirname, '../../../../../../apps/web/e2e/menu-m0/stub-api.cjs'));
const { build, P, RESTAURANT_ID } = require('./fixtures.cjs');
module.exports = async function warmUp() {
  const stub = createStub({ catalogue: build() });
  await stub.listen(Number(process.env.K2_API_PORT));
  try {
    for (const suffix of ['/menu', `/menu/products/${P.combo}`]) {
      const started = Date.now();
      const response = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}${suffix}`, { signal: AbortSignal.timeout(600_000), redirect: 'manual' });
      await response.text();
      console.log(`review route ${suffix} compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
    }
  } finally { await stub.close(); }
};
