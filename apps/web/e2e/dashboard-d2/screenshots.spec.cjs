/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Review screenshots. Written only when K2_SHOT_DIR is set; otherwise the suite is a no-op so CI stays fast.
const path = require('node:path');
const fs = require('node:fs');
const { test, expect } = require('@playwright/test');
const { open, sections, boardRow, BRANCH_MAIN, BRANCH_OTHER } = require('./fixture.cjs');

const dir = process.env.K2_SHOT_DIR;
let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });
test.skip(!dir, 'K2_SHOT_DIR is not set');

const OPERATOR = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'menu.view', 'orders.accept'];
const CASES = [
  ['01-en-ltr-operator', { permissions: OPERATOR }],
  ['02-en-ltr-branch-selected', { permissions: OPERATOR, branch: BRANCH_OTHER.id }],
  ['03-ar-rtl-phone-operator', { locale: 'ar', width: 390, permissions: OPERATOR }],
  ['04-en-ltr-orders-read-only', { permissions: ['orders.view'] }],
  ['05-en-ltr-sessions-only-no-tables-link', { permissions: ['sessions.view'] }],
  ['06-ar-rtl-phone-sessions-only', { locale: 'ar', width: 390, permissions: ['sessions.view'], board: [boardRow(7, BRANCH_MAIN, 2)] }],
  ['07-en-ltr-custom-role-kitchen-only', { permissions: ['orders.view', 'kitchen.view'], role: 'CASHIER', roleName: 'Expo lead' }],
];

for (const [name, options] of CASES) {
  test(`screenshot ${name}`, async ({ page, context }) => {
    const { branch, ...rest } = options;
    fixture = await open(page, context, rest);
    await expect(sections(page).attention).toBeVisible();
    if (branch) {
      await page.getByRole('combobox').first().selectOption(branch);
      await expect.poll(() => fixture.stub.state.calls.some((call) => call.query.includes(`branchId=${branch}`))).toBe(true);
    }
    await page.waitForTimeout(600);
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
  });
}
