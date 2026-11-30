/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI evidence only: this in-memory fixture does not establish Backend authorization or transitions.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, FULL_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');
const { BRANCH_MAIN } = require('../kitchen-k2/stub-api.cjs');
const PAGE = `/staff/restaurants/${RESTAURANT_ID}/tables`;
let stub;
test.describe.configure({ mode: 'serial' });
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });
const detail = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const card = (page, number, locale = 'en') => page.getByRole('article', { name: locale === 'ar' ? `طاولة ${number}` : `Table ${number}`, exact: true });
async function open(page, context, { locale = 'en', permissions = [...FULL_PERMISSIONS, 'orders.markServed'], restaurant = {} } = {}) {
  stub = createStub({ permissions, restaurant });
  crowd(stub);
  stub.state.sessions.find((s) => s.id === 'session-main').rounds[0].order.status = 'READY';
  stub.state.sessions.find((s) => s.id === 'session-n12').rounds[0].order.status = 'READY';
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(PAGE);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.getByTestId('tables-grid').locator('article').first().waitFor();
}
async function select(page, number, locale = 'en') {
  await card(page, number, locale).getByRole('button', { name: locale === 'ar' ? 'عرض الجلسة' : 'View session' }).click();
  await expect(detail(page).getByRole('heading', { name: locale === 'ar' ? `طاولة ${number}` : `Table ${number}` })).toBeVisible();
}
async function screenshot(page, name) {
  const dir = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name) });
}
for (const [locale, width] of [['en', 1920], ['ar', 360]]) {
  test(`${locale}: READY is distinct from SERVED at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, context, { locale });
    await select(page, 1, locale);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    const ready = detail(page).locator('[data-ready-order="true"]');
    await expect(ready).toHaveCount(1);
    const link = ready.getByRole('link', { name: locale === 'ar' ? 'عرض تفاصيل الطلب' : 'View order details' });
    await expect(link).toHaveAttribute('href', `/staff/restaurants/${RESTAURANT_ID}/orders?view=handoff&branch=${BRANCH_MAIN.id}&order=order-main`);
    await ready.scrollIntoViewIfNeeded();
    await screenshot(page, `t4-${locale}-${width}-ready.png`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(stub.mutations()).toEqual([]);
  });
}
test('without orders.view the READY round has no Orders link', async ({ page, context }) => {
  await open(page, context, { permissions: [...FULL_PERMISSIONS.filter((p) => p !== 'orders.view'), 'orders.markServed'] });
  await select(page, 1);
  await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1);
  await expect(detail(page).getByRole('link', { name: 'View order details' })).toHaveCount(0);
  await expect(detail(page).getByRole('button', { name: 'Mark served' })).toHaveCount(0);
  expect(stub.mutations()).toEqual([]);
});
// Table ordering itself grants dashboard-order entitlement; when both features are off,
// the server gates the entire Tables workspace before it can render a session.
test('without table or dashboard ordering entitlement the workspace is gated', async ({ page, context }) => {
  stub = createStub({ permissions: [...FULL_PERMISSIONS, 'orders.markServed'], restaurant: { features: { DASHBOARD_ORDERING: false, TABLE_ORDERING: false } } });
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: 'en', url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(PAGE);
  await expect(page.getByTestId('tables-grid')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View order details' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark served' })).toHaveCount(0);
  expect(stub.mutations()).toEqual([]);
});
test('pending mutation, session switch and authoritative recovery never resend or leak old state', async ({ page, context }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await open(page, context);
  await select(page, 1);
  stub.hold('mutation');
  await detail(page).getByRole('button', { name: 'Mark served' }).click();
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
  expect(stub.mutations().map(({ path, body }) => ({ path, body }))).toEqual([{ path: `/api/v1/restaurants/${RESTAURANT_ID}/orders/order-main/status`, body: { expectedStatus: 'READY', status: 'SERVED' } }]);
  await select(page, 12);
  await expect(detail(page).getByRole('button', { name: 'Mark served' })).toBeDisabled();
  stub.state.mutation = { status: 503, commit: true };
  stub.release('mutation');
  await expect(detail(page).getByRole('heading', { name: 'Table 12' })).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Mark served' })).toBeEnabled();
  await select(page, 1);
  await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(0);
  await expect(detail(page).getByRole('button', { name: 'Mark served' })).toHaveCount(0);
  await expect(detail(page).getByText('Served', { exact: true })).toBeVisible();
  expect(stub.mutations()).toHaveLength(1);
  await screenshot(page, 't4-en-recovered-served.png');
});
