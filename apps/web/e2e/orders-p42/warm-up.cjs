/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this global setup as CommonJS. */
'use strict';
// Same cold-compile warm-up as the Orders P4.1 suite (the Handoff mode is the same route and the same compiled page).
module.exports = require('../orders-p41/warm-up.cjs');
