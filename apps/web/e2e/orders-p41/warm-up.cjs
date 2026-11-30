/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
/**
 * The first request for the Orders route makes `next dev` compile it, which can take well over a test's
 * timeout on a cold runner. Compile it once before any test starts, rendering the real page against a
 * throw-away stub on the suite's API port (so the server-rendered workspace is compiled, not just a redirect).
 * The response itself is irrelevant.
 */
const { createStub, seed, RESTAURANT_ID } = require('./stub-api.cjs');

module.exports = async function warmUp() {
  const stub = seed(createStub());
  await stub.listen(Number(process.env.K2_API_PORT));
  const started = Date.now();
  try {
    const response = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}/orders`, { signal: AbortSignal.timeout(600_000) });
    await response.text();
    console.log(`Orders route compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
  } finally {
    await stub.close();
  }
};
