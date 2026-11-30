/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI smoke only: the stub establishes nothing about Backend authorization or transitions.
const { test, expect } = require('@playwright/test');
const { createStub, seed, RESTAURANT_ID } = require('./stub-api.cjs');

const pagePath = `/staff/restaurants/${RESTAURANT_ID}/orders`;
let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

test('orders page renders the READY cards and opens one order detail', async ({ page, context }) => {
  stub = seed(createStub());
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: 'en', url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(pagePath);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });

  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  const ready = page.locator('section[aria-labelledby="orders-queue-readyForHandoff"]');
  await expect(ready.getByRole('heading', { level: 3 })).toHaveCount(6);
  for (const id of ['order-ready-1', 'order-ready-2', 'order-ready-3', 'order-ready-pickup-1', 'order-ready-delivery-1', 'order-ready-delivery-2']) {
    await expect(ready.locator(`button[data-order-id="${id}"]`)).toBeVisible();
  }
  await expect(ready.getByRole('heading', { name: 'Table 1', exact: true })).toBeVisible();
  await expect(ready.getByRole('heading', { name: 'Mona Adel' })).toBeVisible();
  expect(stub.reads(/\/orders$/).length).toBeGreaterThan(0);

  await ready.locator('button[data-order-id="order-ready-1"]').click();
  const detail = page.getByTestId('order-detail-pane').or(page.getByRole('dialog'));
  await expect(detail.getByText('Koshari', { exact: true })).toBeVisible();
  await expect(detail.getByText('Mint lemonade', { exact: true })).toBeVisible();
  expect(stub.reads(/\/orders\/order-ready-1$/).length).toBeGreaterThan(0);
  expect(stub.mutations()).toEqual([]);
});
