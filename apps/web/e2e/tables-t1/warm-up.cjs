'use strict';
/**
 * The first request for the Tables route makes `next dev` compile it, which can take well over a test's
 * timeout on a cold runner. Compile it once before any test starts. The response itself is irrelevant.
 */
module.exports = async function warmUp() {
  const url = `${process.env.K2_WEB_ORIGIN}/staff/restaurants/11111111-1111-4111-8111-111111111111/tables`;
  const started = Date.now();
  const response = await fetch(url, { signal: AbortSignal.timeout(600_000) });
  await response.text();
  console.log(`Tables route compiled in ${Math.round((Date.now() - started) / 1000)}s (HTTP ${response.status}).`);
};
