/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// The conflict notice in Arabic RTL on a 390px phone modal (the other phone/RTL variants live in the sibling specs).
const { test, expect } = require('@playwright/test');
const { openOrders, openDetail, detailOf, actionButton, firePoll, msg, rx, shot } = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

for (const locale of ['ar', 'en']) {
  test(`1 ${locale} 390: phone modal shows the conflict, blocks the action, then the latest state`, async ({ page, context }) => {
    ({ stub } = await openOrders(page, context, { locale, width: 390, height: 844 }));
    await openDetail(page, 'order-ready-1', locale);
    await expect(page.getByRole('dialog')).toBeVisible();
    const button = actionButton(page, msg(locale, 'orders.action.markServed'));
    stub.moveExternally('order-ready-1', 'SERVED');
    stub.hold('detail:order-ready-1');
    stub.hold('list');
    await button.click();
    await expect(detailOf(page).getByText(rx(locale, 'orders.recovery.conflict'))).toBeVisible();
    await expect(button).toBeDisabled();
    await shot(page, 'conflict', locale, 390);
    stub.release('detail:order-ready-1');
    stub.release('list');
    await expect(detailOf(page).getByText(rx(locale, 'orders.transitionStale'))).toBeVisible();
    await expect(button).toHaveCount(0);
    await shot(page, 'conflict-resolved', locale, 390);
    await firePoll(page);
    await page.waitForTimeout(800);
    expect(stub.mutations()).toHaveLength(1);
  });
}
