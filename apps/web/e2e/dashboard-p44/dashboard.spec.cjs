/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { createStub, seed, RESTAURANT_ID, BRANCH_MAIN } = require('../orders-p41/stub-api.cjs');
const base = `/staff/restaurants/${RESTAURANT_ID}`;
let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

async function openDashboard(page, context, options = {}) {
  const { locale = 'en', width = 1365, ...stubOptions } = options;
  stub = seed(createStub(stubOptions));
  await stub.listen(Number(process.env.K2_API_PORT));
  await page.setViewportSize({ width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(base, { timeout: 120_000 });
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
}

for (const [locale, width] of [['en', 1365], ['ar', 390]]) {
  test(`${locale}: READY links open Handoff; non-READY destinations stay unchanged`, async ({ page, context }) => {
    await openDashboard(page, context, { locale, width, permissions: ['orders.view'] });
    const recent = page.locator('section[aria-labelledby="ops-recent-title"]');
    const ready = recent.locator('a[href*="order=order-ready-3"]');
    await expect(ready).toHaveAttribute('href', `${base}/orders?view=handoff&branch=${BRANCH_MAIN.id}&order=order-ready-3`);
    await expect(recent.locator('a[href*="order=order-pending-1"]')).toHaveAttribute('href', `${base}/orders?order=order-pending-1`);
    await expect(recent.locator('a[href*="order=order-accepted-1"]')).toHaveAttribute('href', `${base}/orders?order=order-accepted-1`);
    await expect(recent.locator(`a[href="${base}/orders"]`)).toHaveCount(1);
    const attention = page.locator('section[aria-labelledby="ops-attention-title"]');
    await expect(attention.locator(`a[href="${base}/orders?status=PENDING&sort=oldest"]`)).toHaveCount(1);
    const readyQueue = attention.locator(`a[href="${base}/orders?view=handoff"]`);
    await expect(readyQueue).toBeVisible();
    await ready.click();
    await expect(page).toHaveURL(new RegExp(`/orders\\?view=handoff&branch=${BRANCH_MAIN.id}&order=order-ready-3$`));
    await expect(page.getByTestId('order-detail-pane').or(page.getByRole('dialog')).getByText('Koshari', { exact: true })).toBeVisible();
    expect(stub.state.calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });
}

test('READY queue and order links carry selected Branch and open the scoped Handoff', async ({ page, context }) => {
  await openDashboard(page, context, { permissions: ['orders.view'] });
  await page.locator('section[aria-labelledby="ops-recent-title"] a[href*="order=order-ready-3"]').waitFor();
  await page.getByRole('combobox').selectOption(BRANCH_MAIN.id);
  const attention = page.locator('section[aria-labelledby="ops-attention-title"]');
  const queueHref = `${base}/orders?view=handoff&branch=${BRANCH_MAIN.id}`;
  await expect(attention.locator(`a[href="${queueHref}"]`)).toBeVisible();
  const ready = page.locator('section[aria-labelledby="ops-recent-title"] a[href*="order=order-ready-3"]');
  await expect(ready).toHaveAttribute('href', `${queueHref}&order=order-ready-3`);
  await attention.locator(`a[href="${queueHref}"]`).click();
  await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${BRANCH_MAIN.id}$`));
  await expect(page.getByRole('combobox').first()).toHaveValue(BRANCH_MAIN.id);
  await expect(page.locator('button[data-order-id="order-ready-3"]')).toBeVisible();
  await expect(page.locator('button[data-order-id="order-ready-delivery-2"]')).toHaveCount(0);
});

for (const [name, options] of [
  ['no orders.view', { permissions: ['sessions.view'] }],
  ['no ordering entitlement', { permissions: ['orders.view', 'sessions.view'], restaurant: { features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false } } }],
]) {
  test(`${name}: Dashboard offers no Handoff and reads no orders`, async ({ page, context }) => {
    await openDashboard(page, context, options);
    await expect(page.locator('a[href*="view=handoff"]')).toHaveCount(0);
    expect(stub.state.calls.filter((call) => /\/orders(?:\/|$)/.test(call.path))).toEqual([]);
  });
}
