/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { makeOrder } = require('../orders-p41/stub-api.cjs');
const { open, root, BRANCH_MAIN, BRANCH_OTHER } = require('./fixture.cjs');
let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });
const attention = page => page.locator('section[aria-labelledby="ops-attention-title"]');
const recent = page => page.locator('section[aria-labelledby="ops-recent-title"]');
const alertFor = (page, label) => page.getByRole('alert').filter({ hasText: label });

for (const [source, label] of [['orders', 'Orders'], ['board', 'Tables'], ['current', 'Performance'], ['previous', 'Previous period'], ['qr', 'Restaurant QR']]) {
  test(`${source} failure is isolated and Retry reads only that source`, async ({ page, context }) => {
    fixture = await open(page, context, { fail: [source] });
    const alert = alertFor(page, `${label} could not be loaded.`);
    await expect(alert).toBeVisible();
    if (source !== 'orders') await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
    if (source !== 'current') await expect(page.locator('section[aria-labelledby="ops-period-title"]')).toContainText('31');
    // Wait until every source has settled, so later counts measure this retry alone.
    await expect.poll(() => ['orders', 'board', 'current', 'previous', 'qr'].every(key => fixture.state.calls.some(call => call.source === key))).toBe(true);
    const before = fixture.state.calls.length;
    fixture.state.failures.delete(source);
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(alert).toHaveCount(0);
    expect(fixture.state.calls.slice(before).map(call => call.source)).toEqual([source]);
  });
}

test('failed empty orders never claim all clear; retry reveals the real empty state', async ({ page, context }) => {
  fixture = await open(page, context, { orders: [], fail: ['orders'] });
  const error = alertFor(page, 'Orders could not be loaded.');
  await expect(error).toBeVisible();
  await expect(attention(page)).not.toContainText('Everything is on track');
  await expect(recent(page)).not.toContainText('No orders yet.');
  fixture.state.failures.delete('orders');
  await error.getByRole('button', { name: 'Retry' }).click();
  await expect(recent(page)).toContainText('No orders yet.');
  await expect(attention(page)).toContainText('Everything is on track');
});

test('refreshing an empty source does not present its old empty result as current', async ({ page, context }) => {
  fixture = await open(page, context, { orders: [] });
  await expect(attention(page)).toContainText('Everything is on track');
  await expect(recent(page)).toContainText('No orders yet.');
  fixture.state.held.add('orders:all');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => fixture.state.parked.some(item => item.source === 'orders')).toBe(true);
  await expect(attention(page)).not.toContainText('Everything is on track');
  await expect(recent(page)).not.toContainText('No orders yet.');
  fixture.release('orders');
  await expect(attention(page)).toContainText('Everything is on track');
  await expect(recent(page)).toContainText('No orders yet.');
});

test('refreshing zero performance does not present old zeroes as current', async ({ page, context }) => {
  fixture = await open(page, context, { emptyMetrics: true });
  const period = page.locator('section[aria-labelledby="ops-period-title"]');
  await expect(period).toContainText('0.00');
  fixture.state.held.add('current:all');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => fixture.state.parked.some(item => item.source === 'current')).toBe(true);
  await expect(period).not.toContainText('0.00');
  fixture.release('current');
  await expect(period).toContainText('0.00');
});

test('stale nonempty data keeps its last successful timestamp across failed retries', async ({ page, context }) => {
  fixture = await open(page, context);
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
  fixture.state.failures.add('orders');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const stale = alertFor(page, 'Orders could not be refreshed; last successful update');
  await expect(stale).toBeVisible();
  const first = await stale.locator('span').first().innerText();
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
  await stale.getByRole('button', { name: 'Retry' }).click();
  await expect(stale.locator('span').first()).toHaveText(first);
  fixture.state.failures.delete('orders');
  await stale.getByRole('button', { name: 'Retry' }).click();
  await expect(stale).toHaveCount(0);
});

test('403 after successful QR read removes retained state instead of claiming it is active', async ({ page, context }) => {
  fixture = await open(page, context);
  const status = page.getByRole('region', { name: 'Restaurant status' });
  await expect(status).toContainText('Active');
  fixture.state.denied.add('qr');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(alertFor(page, 'Restaurant QR could not be loaded.')).toBeVisible();
  await expect(status).not.toContainText('Active');
});

test('permission-gated sources are never requested', async ({ page, context }) => {
  fixture = await open(page, context, { access: ['orders.view'] });
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
  expect(fixture.state.calls.filter(call => call.source !== 'orders')).toEqual([]);
});

for (const [locale, width, readyLabel, ageLabel] of [
  ['en', 1365, 'Orders ready, not handed over', 'Age since oldest order was created'],
  ['ar', 390, 'طلبات جاهزة لم تُسلَّم', 'الوقت منذ إنشاء أقدم طلب'],
]) {
  test(`${locale}: all READY ages count and the age is since order creation`, async ({ page, context }) => {
    const orders = [makeOrder({ id: 'ready-new', status: 'READY', minutesAgo: 1 }), makeOrder({ id: 'ready-old', status: 'READY', minutesAgo: 42 }), makeOrder({ id: 'served', status: 'SERVED', minutesAgo: 60 })];
    fixture = await open(page, context, { locale, width, orders, access: ['orders.view'] });
    const ready = attention(page).locator(`a[href="${root}/orders?view=handoff"]`);
    await expect(ready).toContainText(readyLabel);
    await expect(ready).toContainText('2');
    await expect(ready).toContainText(ageLabel);
    await expect(ready).toContainText('42');
  });
}

test('a hung read times out without overlapping visibility refreshes', async ({ page, context }) => {
  fixture = await open(page, context, { access: ['orders.view'] });
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
  fixture.state.held.add('orders:all');
  const before = fixture.state.calls.filter(call => call.source === 'orders').length;
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => fixture.state.parked.filter(item => item.source === 'orders').length).toBe(1);
  expect(fixture.state.calls.filter(call => call.source === 'orders').length - before).toBe(1);
  await expect(alertFor(page, 'Orders could not be refreshed; last successful update')).toBeVisible({ timeout: 15_000 });
  fixture.release('orders');
});

test('a late old-Branch response cannot replace the current Branch', async ({ page, context }) => {
  fixture = await open(page, context, { access: ['orders.view'] });
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toBeVisible();
  fixture.state.held.add(`orders:${BRANCH_MAIN.id}`);
  const scope = page.getByRole('combobox').first();
  await scope.selectOption(BRANCH_MAIN.id);
  await expect.poll(() => fixture.state.parked.some(item => item.source === 'orders' && item.branch === BRANCH_MAIN.id)).toBe(true);
  await scope.selectOption(BRANCH_OTHER.id);
  const garden = recent(page).locator('a[href*="order=order-ready-delivery-2"]');
  await expect(garden).toBeVisible();
  fixture.release('orders', BRANCH_MAIN.id);
  await expect.poll(() => fixture.state.calls.some(call => call.source === 'orders' && call.branch === BRANCH_MAIN.id && call.finished)).toBe(true);
  await expect(garden).toBeVisible();
  await expect(recent(page).locator('a[href*="order=order-ready-3"]')).toHaveCount(0);
});

test('late performance response from the previous Branch cannot overwrite the new Branch', async ({ page, context }) => {
  fixture = await open(page, context);
  const period = page.locator('section[aria-labelledby="ops-period-title"]');
  await expect(period).toContainText('31');
  fixture.state.held.add(`current:${BRANCH_MAIN.id}`);
  const scope = page.getByRole('combobox').first();
  await scope.selectOption(BRANCH_MAIN.id);
  await expect.poll(() => fixture.state.parked.some(item => item.source === 'current' && item.branch === BRANCH_MAIN.id)).toBe(true);
  await scope.selectOption(BRANCH_OTHER.id);
  await expect(period).toContainText('73');
  fixture.release('current', BRANCH_MAIN.id);
  await expect.poll(() => fixture.state.calls.some(call => call.source === 'current' && call.branch === BRANCH_MAIN.id && call.finished)).toBe(true);
  await expect(period).toContainText('73');
  await expect(period).not.toContainText('31');
});

test('switching range replaces current and previous period without re-reading live sources', async ({ page, context }) => {
  fixture = await open(page, context);
  await expect(page.locator('section[aria-labelledby="ops-period-title"]')).toContainText('31');
  const before = fixture.state.calls.length;
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await expect.poll(() => fixture.state.calls.slice(before).filter(call => call.source === 'current' || call.source === 'previous').length).toBeGreaterThanOrEqual(2);
  await expect(page.locator('section[aria-labelledby="ops-period-title"]')).toContainText('82');
  await expect(page.locator('section[aria-labelledby="ops-period-title"]')).not.toContainText('31');
  const later = fixture.state.calls.slice(before);
  expect(later.filter(call => ['orders', 'board', 'qr'].includes(call.source))).toEqual([]);
  expect(later.some(call => call.query.includes('range=last7'))).toBe(true);
  expect(later.some(call => call.query.includes('range=custom'))).toBe(true);
});
