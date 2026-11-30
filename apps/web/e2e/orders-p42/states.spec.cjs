/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Loading, empty, failed and stale states; read-only access; permission / entitlement gates; narrow screens and RTL.
const { test, expect } = require('@playwright/test');
const {
  openOrders, openHandoff, openDetail, detailOf, card, handoffTab, queue, group, firePoll, msg, rx, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const ordersReads = () => stub.state.calls.filter((call) => call.method === 'GET' && /\/orders(\/|$)/.test(call.path));
const retry = (page) => page.getByRole('button', { name: msg('en', 'common.retry'), exact: true });

test('1 en: loading state until the first read lands, no counts invented', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { prepare: (s) => s.hold('list') }));
  await expect(queue(page).getByText(msg('en', 'orders.loading'))).toBeVisible();
  await expect(page.getByTestId('handoff-summary')).toHaveCount(0);
  await expect(page.getByTestId('handoff-count-READY')).toHaveCount(0);
  await expect(handoffTab(page)).not.toContainText(/\d/);
  stub.release('list');
  await expect(card(page, 'order-ready-1')).toBeVisible();
  await expect(queue(page).getByText(msg('en', 'orders.loading'))).toHaveCount(0);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('6');
});

test('2 en: empty queue says nothing is waiting, with zero counts', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { seeded: false }));
  await expect(queue(page).getByText(msg('en', 'orders.handoff.empty.title'))).toBeVisible();
  await expect(queue(page).getByText(msg('en', 'orders.handoff.empty.hint'))).toBeVisible();
  await expect(page.getByTestId('handoff-summary')).toContainText(msg('en', 'orders.handoff.summary', { ready: 0, out: 0 }));
  await expect(page.getByTestId('handoff-group-READY')).toHaveCount(0);
  await shot(page, 'empty', 'en', 1365);
});

test('3 en: one empty group is stated, the other still lists its orders', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {
    prepare: (s) => { s.state.orders = s.state.orders.filter((order) => order.status !== 'READY'); },
  }));
  await expect(group(page, 'READY').getByText(msg('en', 'orders.handoff.groupEmpty.READY'))).toBeVisible();
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('0');
  await expect(card(page, 'order-ofd-1')).toBeVisible();
  await expect(page.getByTestId('handoff-count-OUT_FOR_DELIVERY')).toHaveText('1');
});

test('4 en: first load fails -> error with Retry, no counts; Retry recovers', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { prepare: (s) => { s.state.fail.list = true; } }));
  await expect(page.getByRole('alert').filter({ hasText: msg('en', 'orders.loadFailed') })).toBeVisible();
  await expect(page.getByTestId('handoff-summary')).toHaveCount(0);
  await expect(queue(page).getByText(msg('en', 'orders.handoff.empty.title'))).toHaveCount(0); // not "nothing to hand off"
  await expect(page.locator('button[data-order-id]')).toHaveCount(0);
  stub.state.fail.list = false;
  await retry(page).click();
  await expect(card(page, 'order-ready-1')).toBeVisible();
  await expect(page.getByTestId('handoff-summary')).toBeVisible();
});

test('5 en: a failed refresh keeps the last queue but says its counts may be out of date; recovery clears it', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await expect(card(page, 'order-ready-1')).toBeVisible();
  stub.state.fail.list = true;
  await firePoll(page);
  await expect(page.getByTestId('orders-freshness')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('handoff-summary')).toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('handoff-summary')).toContainText(rx('en', 'orders.handoff.summaryStale'));
  await expect(page.getByRole('alert').filter({ hasText: /may be out of date/ })).toBeVisible();
  await expect(card(page, 'order-ready-1')).toBeVisible(); // never blanked
  await shot(page, 'stale', 'en', 1365);
  stub.state.fail.list = false;
  await firePoll(page);
  await expect(page.getByTestId('handoff-summary')).not.toHaveAttribute('data-stale', 'true');
  await expect(page.getByTestId('orders-freshness')).not.toHaveAttribute('data-stale', 'true');
});

for (const [name, permissions] of [['orders.view only', ['orders.view']], ['kitchen role without orders.markServed', ['orders.view', 'kitchen.update']]]) {
  test(`6 en: read-only (${name}) -> queue and detail visible, notice shown, no action, no PATCH`, async ({ page, context }) => {
    ({ stub } = await openHandoff(page, context, { permissions }));
    await expect(page.getByText(msg('en', 'orders.handoff.readOnly'))).toBeVisible();
    await expect(page.getByTestId('handoff-count-READY')).toHaveText('6');
    for (const id of ['order-ready-1', 'order-ready-pickup-1', 'order-ready-delivery-1', 'order-ofd-1']) {
      await openDetail(page, id);
      await expect(detailOf(page).getByRole('button', { name: /Mark |Out for delivery/ })).toHaveCount(0);
    }
    expect(stub.mutations()).toEqual([]);
    await shot(page, 'readonly', 'en', 1365);
  });
}

test('7 en: without orders.view, or without the ordering entitlement, Handoff mode is not offered and no order is read', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, { search: '?view=handoff', awaitCards: false, permissions: [] }));
  await expect(page.getByText(/do not have permission to view this Restaurant's Orders/)).toBeVisible();
  await expect(queue(page)).toHaveCount(0);
  expect(ordersReads()).toEqual([]);
  await stub.close();

  ({ stub } = await openOrders(page, context, {
    search: '?view=handoff', awaitCards: false, restaurant: { features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false } },
  }));
  await expect(queue(page)).toHaveCount(0);
  await expect(page.locator('button[data-order-id]')).toHaveCount(0);
  expect(ordersReads()).toEqual([]);
});

for (const locale of ['ar', 'en']) {
  test(`8 ${locale} 390: phone shows the order in one-task focus (4.3 adds its behaviour); URL, back to queue and Back work`, async ({ page, context }) => {
    ({ stub } = await openHandoff(page, context, { locale, width: 390, height: 844 }));
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await expect(page.getByTestId('handoff-count-READY')).toHaveText('6');
    await shot(page, 'queue', locale, 390);
    // No horizontal overflow on the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await card(page, 'order-ready-delivery-1').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page).toHaveURL(/view=handoff&order=order-ready-delivery-1$/);
    await shot(page, 'dialog', locale, 390);
    await page.getByRole('dialog').getByRole('button', { name: msg(locale, 'orders.focus.back'), exact: true }).first().click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/view=handoff$/);
    await page.goBack();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('9 ar 1365: Arabic RTL split, selected card and detail side by side, mixed Arabic / Latin text isolated', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { locale: 'ar', search: '?view=handoff&order=order-ready-pickup-1' }));
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(card(page, 'order-ready-pickup-1')).toHaveAttribute('aria-current', 'true');
  // RTL: the queue (first column) sits on the right of the detail pane.
  const queueBox = await queue(page).boundingBox();
  const paneBox = await page.getByTestId('order-detail-pane').boundingBox();
  expect(queueBox.x).toBeGreaterThan(paneBox.x);
  await expect(page.getByTestId('handoff-age').first()).toContainText(msg('ar', 'orders.handoff.age', { age: '' }).trim());
  await shot(page, 'split-selected', 'ar', 1365);
});
