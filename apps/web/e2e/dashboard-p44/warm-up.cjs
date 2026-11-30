/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
// Compile both real destinations against the fixture before the test timeout starts.
const { createStub, seed, RESTAURANT_ID } = require('../orders-p41/stub-api.cjs');

module.exports = async function warmUp() {
  const stub = seed(createStub());
  await stub.listen(Number(process.env.K2_API_PORT));
  try {
    for (const suffix of ['', '/orders?view=handoff']) {
      const started = Date.now();
      const response = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}${suffix}`, {
        signal: AbortSignal.timeout(600_000),
      });
      await response.text();
      console.log(`Dashboard destination ${suffix || '/'} compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
    }
  } finally {
    await stub.close();
  }
};
