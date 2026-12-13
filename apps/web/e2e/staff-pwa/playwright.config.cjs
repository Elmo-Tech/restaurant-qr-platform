/* eslint-disable @typescript-eslint/no-require-imports -- shared Playwright harness. */
'use strict';
const path = require('node:path');
const { defineConfig } = require('@playwright/test');
if (!process.env.K2_WEB_ORIGIN || !process.env.K2_ARTIFACTS) throw new Error('Use the K2 production runner.');
module.exports = defineConfig({
  testDir: __dirname, testMatch: '*.spec.cjs', outputDir: path.join(process.env.K2_ARTIFACTS, 'test-results'),
  reporter: [['list']], workers: 1, retries: 0, timeout: 120_000, expect: { timeout: 15_000 },
  use: { baseURL: process.env.K2_WEB_ORIGIN, browserName: 'chromium', viewport: { width: 390, height: 844 }, trace: 'retain-on-failure' },
});
