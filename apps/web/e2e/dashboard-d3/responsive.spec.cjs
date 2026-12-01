/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Phase 5 D3: the Dashboard adapts to what the member sees and stays readable, unclipped and reachable from 320 to
// 1920 px, in English LTR and Arabic RTL, with very long names and very large numbers.
const { test, expect } = require('@playwright/test');
const { open, sections, boardRow, BRANCH_MAIN } = require('../dashboard-d2/fixture.cjs');
const { measurePage, stressOrders, LONG_RESTAURANT, LONG_BRANCH_MAIN, LONG_BRANCH_OTHER } = require('./audit.cjs');

let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });

const FULL = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'menu.view', 'orders.accept', 'analytics.view', 'tables.manage', 'restaurant.view'];
const PROFILES = {
  // Every section, very long Restaurant / Branch / customer names, very large counts and amounts.
  full: () => ({ permissions: FULL, bigNumbers: true, orders: stressOrders(), branches: [LONG_BRANCH_MAIN, LONG_BRANCH_OTHER], restaurant: { name: LONG_RESTAURANT },
    board: [boardRow(7, LONG_BRANCH_MAIN, 1234), boardRow(3, LONG_BRANCH_OTHER, 99), boardRow(12345, BRANCH_MAIN, 0)] }),
  ordersOnly: () => ({ permissions: ['orders.view'], restaurant: { name: LONG_RESTAURANT } }),
  sessionsOnly: () => ({ permissions: ['sessions.view'], branches: [LONG_BRANCH_MAIN, LONG_BRANCH_OTHER] }),
  analyticsOnly: () => ({ permissions: ['analytics.view', 'orders.view'], bigNumbers: true }),
};
const WIDTHS = [320, 360, 390, 430, 768, 834, 1365, 1920];

const ORDER = ['ops-attention-title', 'ops-actions-title', 'ops-tables-title', 'ops-recent-title', 'ops-period-title'];

async function expectClean(page, width, label) {
  const found = await measurePage(page, width < 1024 ? 44 : 24, 24);
  expect(found.docOverflow, `${label}: horizontal page overflow`).toBeLessThanOrEqual(0);
  expect(found.overflowOut, `${label}: content leaves its box or the viewport`).toEqual([]);
  expect(found.clipped, `${label}: clipped text`).toEqual([]);
  expect(found.emptyColumns, `${label}: empty grid column`).toEqual([]);
  expect(found.unnamed, `${label}: control without an accessible name`).toEqual([]);
  expect(found.tinyTargets, `${label}: target below the WCAG 2.2 minimum`).toEqual([]);
  expect(found.smallTargets, `${label}: Dashboard control below 44px on a touch width`).toEqual([]);
}

for (const [name, profile] of Object.entries(PROFILES)) {
  for (const locale of ['en', 'ar']) {
    for (const width of WIDTHS) {
      test(`${name} ${locale} ${width}px: no overflow, clipping, empty column or undersized control`, async ({ page, context }) => {
        fixture = await open(page, context, { ...profile(), locale, width });
        await sections(page).attention.waitFor({ state: 'visible' }).catch(() => {});
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);
        await expectClean(page, width, `${name}/${locale}/${width}`);
      });
    }
  }
}

for (const [locale, width] of [['en', 390], ['ar', 390], ['en', 1365], ['ar', 1920]]) {
  test(`${locale} ${width}px: the approved hierarchy is kept, top to bottom`, async ({ page, context }) => {
    fixture = await open(page, context, { ...PROFILES.full(), locale, width });
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    const tops = await page.evaluate((ids) => ids.map((id) => {
      const heading = document.getElementById(id);
      return heading ? Math.round(heading.getBoundingClientRect().top + window.scrollY) : null;
    }), ORDER);
    const present = tops.filter((top) => top !== null);
    expect(present.length).toBeGreaterThanOrEqual(4);
    // urgent work -> operational state -> recent items -> analytics
    const [attention, actions, tables, recent, period] = tops;
    const status = await page.locator('section[aria-label="Restaurant status"], section[aria-label="حالة المطعم"]').evaluate((node) => Math.round(node.getBoundingClientRect().top + window.scrollY));
    expect(attention).toBeLessThan(actions);
    expect(actions).toBeLessThan(status);
    expect(status).toBeLessThan(Math.min(tables, recent));
    expect(Math.max(tables, recent)).toBeLessThan(period);
  });
}
