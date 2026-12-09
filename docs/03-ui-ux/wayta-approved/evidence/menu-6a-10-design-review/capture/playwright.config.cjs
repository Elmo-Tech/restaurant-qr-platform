/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads this config as CommonJS. */
'use strict';
const path = require('node:path');
const { defineConfig } = require('@playwright/test');
if (!process.env.K2_WEB_ORIGIN || !process.env.K2_ARTIFACTS) throw new Error('Use capture/run.sh.');
module.exports = defineConfig({
  testDir: __dirname, testMatch: '*.spec.cjs', outputDir: path.join(process.env.K2_ARTIFACTS, 'test-results'),
  globalSetup: path.join(__dirname, 'warm-up.cjs'),
  reporter: [['list']], workers: 1, retries: 0, timeout: 300_000, expect: { timeout: 20_000 },
  use: { baseURL: process.env.K2_WEB_ORIGIN, browserName: 'chromium',
    ...(process.env.K2_CHROMIUM_EXECUTABLE ? { launchOptions: { executablePath: process.env.K2_CHROMIUM_EXECUTABLE } } : {}),
    locale: 'en-US', timezoneId: 'Africa/Cairo', reducedMotion: 'reduce' },
});
