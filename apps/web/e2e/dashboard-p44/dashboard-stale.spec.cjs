/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Browser UI evidence only: the in-memory fixture does not prove Backend authorization or lifecycle rules.
const { test, expect } = require('@playwright/test');
const { createStub, seed, RESTAURANT_ID, BRANCH_OTHER } = require('../orders-p41/stub-api.cjs');
const { msg, detailOf } = require('../orders-p41/helpers.cjs');

test('Dashboard stale READY link opens the current order rather than acting on the old status', async ({ page, context }) => {
  const stub = seed(createStub({ permissions: ['orders.view'] }));
  await stub.listen(Number(process.env.K2_API_PORT));
  try {
    const root = `/staff/restaurants/${RESTAURANT_ID}`;
    const ready = 'order-ready-delivery-2';
    await context.addCookies([{ name: 'staff_ui_locale', value: 'en', url: process.env.K2_WEB_ORIGIN }]);
    await page.goto(root);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true }).selectOption(BRANCH_OTHER.id);
    const link = page.locator(`section[aria-labelledby="ops-recent-title"] a[href="${root}/orders?view=handoff&branch=${BRANCH_OTHER.id}&order=${ready}"]`);
    await expect(link).toBeVisible();
    stub.moveExternally(ready, 'SERVED');
    await link.click();
    await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${BRANCH_OTHER.id}&order=${ready}$`));
    await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();
    await expect(detailOf(page).getByText(msg('en', 'orders.status.DELIVERED'), { exact: true }).first()).toBeVisible();
    await expect(page.locator(`button[data-order-id="${ready}"]`)).toHaveCount(0);
    expect(stub.reads(new RegExp(`/orders/${ready}$`)).length).toBeGreaterThan(0);
    expect(stub.mutations()).toEqual([]);
  } finally {
    await stub.close();
  }
});
