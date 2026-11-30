/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Actual Next.js navigation with T1 fixture plus intercepted Orders reads; not Backend authorization evidence.
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, READ_ONLY_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');
const { msg, detailOf } = require('../orders-p41/helpers.cjs');
const root = `/staff/restaurants/${RESTAURANT_ID}`;
const api = `/api/v1/restaurants/${RESTAURANT_ID}/orders`;
const copy = {
  en: { table: 'Table 1', view: 'View session', link: 'View order details', stale: /^Not up to date · last updated \S/, retry: 'Retry' },
  ar: { table: 'طاولة 1', view: 'عرض الجلسة', link: 'عرض تفاصيل الطلب', stale: /^غير محدّثة · آخر تحديث \S/, retry: 'إعادة المحاولة' },
};
let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

async function openTable(page, context, locale, width, destinationStatus = 'READY') {
  stub = createStub({ permissions: READ_ONLY_PERMISSIONS });
  crowd(stub);
  const session = stub.state.sessions.find((entry) => entry.id === 'session-main');
  session.rounds[0].order.status = 'READY';
  const round = session.rounds[0].order;
  const common = {
    id: round.id, createdAt: round.createdAt, status: destinationStatus, type: round.type,
    branch: session.branch, table: session.table, customer: null, currencyCode: round.currencyCode, totalAmount: round.totalAmount,
  };
  const reads = [];
  await context.route(`**${api}**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== 'GET' || ![api, `${api}/order-main`].includes(url.pathname)) return route.continue();
    reads.push(url.pathname + url.search);
    const list = [{ ...common, deliveryZoneName: null, itemCount: 1 }];
    const detail = {
      ...common, restaurant: { id: RESTAURANT_ID, name: 'Fixture Restaurant' }, delivery: null,
      subtotalAmount: '120.00', deliveryFee: '0.00', discountTotal: '0.00',
      items: [{ ...round.items[0], productNameSnapshot: 'Navigation fixture meal', discountAmount: '0.00' }],
      statusHistory: [{ previousStatus: null, newStatus: destinationStatus, transitionedAt: round.createdAt }],
    };
    await route.fulfill({ json: { data: url.pathname === api ? list : detail }, headers: {
      'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true',
    } });
  });
  await stub.listen(Number(process.env.K2_API_PORT));
  await page.setViewportSize({ width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(`${root}/tables`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const l = copy[locale];
  await page.getByRole('article', { name: l.table, exact: true }).getByRole('button', { name: l.view }).click();
  const drawer = page.locator('[aria-labelledby="session-drawer-title"]');
  await expect(drawer.getByRole('heading', { name: l.table })).toBeVisible();
  return { session, drawer, reads };
}

for (const [locale, width] of [['en', 1920], ['ar', 360]]) {
  test(`${locale}: read-only Tables link opens scoped Handoff and survives browser history`, async ({ page, context }) => {
    const { session, drawer, reads } = await openTable(page, context, locale, width);
    const link = drawer.getByRole('link', { name: copy[locale].link, exact: true });
    const target = `${root}/orders?view=handoff&branch=${session.branch.id}&order=order-main`;
    await expect(link).toHaveAttribute('href', target);
    await link.click();
    await expect(page).toHaveURL(`${process.env.K2_WEB_ORIGIN}${target}`, { timeout: 60_000 });
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await expect(detailOf(page).getByText('Navigation fixture meal', { exact: true })).toBeVisible();
    await expect(detailOf(page).getByRole('button', { name: /Mark served|تحديد كمُقدَّم/ })).toHaveCount(0);
    if (width > 1000) await expect(page.getByText(msg(locale, 'orders.handoff.readOnly'))).toBeVisible();
    expect(reads.some((url) => url.includes(`branchId=${session.branch.id}`))).toBe(true);
    expect(reads).toContain(`${api}/order-main`);
    await page.goBack();
    await expect(page).toHaveURL(`${process.env.K2_WEB_ORIGIN}${root}/tables`);
    await page.goForward();
    await expect(page).toHaveURL(`${process.env.K2_WEB_ORIGIN}${target}`);
    await expect(detailOf(page).getByText('Navigation fixture meal', { exact: true })).toBeVisible();
    expect(stub.mutations()).toEqual([]);
  });

  test(`${locale}: stale Tables detail removes the link until authoritative refresh recovers`, async ({ page, context }) => {
    const { drawer } = await openTable(page, context, locale, width);
    const link = drawer.getByRole('link', { name: copy[locale].link, exact: true });
    await expect(link).toBeVisible();
    stub.state.fail.detail = true;
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(drawer.getByTestId('session-drawer-updated')).toHaveText(copy[locale].stale);
    await expect(link).toHaveCount(0);
    stub.state.fail.detail = false;
    await drawer.getByRole('button', { name: copy[locale].retry, exact: true }).click();
    await expect(link).toBeVisible();
    expect(stub.mutations()).toEqual([]);
  });
}

test('an order served after the Tables snapshot opens current detail but is absent from the queue', async ({ page, context }) => {
  const { session, drawer, reads } = await openTable(page, context, 'en', 1920, 'SERVED');
  await drawer.getByRole('link', { name: copy.en.link, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${session.branch.id}&order=order-main$`));
  await expect(detailOf(page).getByText('Navigation fixture meal', { exact: true })).toBeVisible();
  await expect(detailOf(page).getByText(msg('en', 'orders.status.SERVED'), { exact: true }).first()).toBeVisible();
  await expect(page.locator('button[data-order-id="order-main"]')).toHaveCount(0);
  expect(reads).toContain(`${api}/order-main`);
  expect(stub.mutations()).toEqual([]);
});
