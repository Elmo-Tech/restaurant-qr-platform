/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Review screenshots. Written only when K2_SHOT_DIR is set; otherwise the suite is a no-op so CI stays fast.
const path = require('node:path');
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { open, sections, boardRow, BRANCH_MAIN } = require('../dashboard-d2/fixture.cjs');
const { stressOrders, LONG_RESTAURANT, LONG_BRANCH_MAIN, LONG_BRANCH_OTHER } = require('./audit.cjs');

const dir = process.env.K2_SHOT_DIR;
let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });
test.skip(!dir, 'K2_SHOT_DIR is not set');

const FULL = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'menu.view', 'menu.manage', 'orders.accept', 'analytics.view', 'tables.manage', 'restaurant.view', 'restaurant.manage'];
const stress = () => ({
  permissions: FULL, allBranches: true, bigNumbers: true, orders: stressOrders(), branches: [LONG_BRANCH_MAIN, LONG_BRANCH_OTHER], restaurant: { name: LONG_RESTAURANT },
  board: [boardRow(7, LONG_BRANCH_MAIN, 1234), boardRow(3, LONG_BRANCH_OTHER, 99), boardRow(12345, BRANCH_MAIN, 0)],
});

const CASES = [
  ['01-en-320-phone-stress', { ...stress(), width: 320 }],
  ['02-en-390-phone-stress', { ...stress(), width: 390 }],
  ['03-ar-rtl-320-phone-stress', { ...stress(), width: 320, locale: 'ar' }],
  ['04-ar-rtl-430-phone-stress', { ...stress(), width: 430, locale: 'ar' }],
  ['05-en-834-tablet-stress', { ...stress(), width: 834 }],
  ['06-ar-rtl-768-tablet-stress', { ...stress(), width: 768, locale: 'ar' }],
  ['07-en-1365-desktop-stress', { ...stress(), width: 1365 }],
  ['08-ar-rtl-1920-desktop-stress', { ...stress(), width: 1920, locale: 'ar' }],
  ['09-en-1365-orders-only-adaptive', { permissions: ['orders.view'], width: 1365 }],
  ['10-en-1365-sessions-only-adaptive', { permissions: ['sessions.view'], width: 1365 }],
  ['11-en-390-text-200-percent', { ...stress(), width: 390, zoom: true }],
  ['12-en-1365-text-200-percent', { ...stress(), width: 1365, zoom: true }],
  ['13-en-1365-keyboard-focus', { permissions: FULL, allBranches: true, width: 1365, focus: true }],
];

for (const [name, options] of CASES) {
  test(`screenshot ${name}`, async ({ page, context }) => {
    const { zoom, focus, ...rest } = options;
    fixture = await open(page, context, rest);
    await expect(sections(page).attention).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(700);
    if (zoom) { await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; }); await page.waitForTimeout(500); }
    if (focus) {
      await sections(page).attention.getByRole('link').first().focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
    }
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: !focus });
  });
}
