/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI navigation evidence only: neither fixture establishes Backend authorization or transitions.
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, FULL_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');

const base = `/api/v1/restaurants/${RESTAURANT_ID}/orders`;
const pagePath = `/staff/restaurants/${RESTAURANT_ID}/tables`;
let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

for (const [locale, width] of [['en', 1920], ['ar', 360]]) {
  test(`${locale}: READY round opens its actual Handoff detail with branch scope`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    stub = createStub({ permissions: [...FULL_PERMISSIONS, 'orders.markServed'] });
    crowd(stub);
    const session = stub.state.sessions.find((entry) => entry.id === 'session-main');
    session.rounds[0].order.status = 'READY';
    const round = session.rounds[0].order;
    const common = {
      id: round.id, createdAt: round.createdAt, status: round.status, type: round.type,
      branch: session.branch, table: session.table, customer: null,
      currencyCode: round.currencyCode, totalAmount: round.totalAmount,
    };
    const list = [{ ...common, deliveryZoneName: null, itemCount: 1 }];
    const detail = {
      ...common, restaurant: { id: RESTAURANT_ID, name: 'Fixture Restaurant' }, delivery: null,
      subtotalAmount: '120.00', deliveryFee: '0.00', discountTotal: '0.00',
      items: [{ ...round.items[0], productNameSnapshot: 'Navigation fixture meal', discountAmount: '0.00' }],
      statusHistory: [{ previousStatus: null, newStatus: 'READY', transitionedAt: round.createdAt }],
    };
    const reads = [];
    await context.route(`**${base}**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' || ![base, `${base}/order-main`].includes(url.pathname)) {
        return route.continue();
      }
      reads.push(url.pathname);
      await route.fulfill({ json: { data: url.pathname === base ? list : detail }, headers: {
        'access-control-allow-origin': process.env.K2_WEB_ORIGIN,
        'access-control-allow-credentials': 'true',
      } });
    });
    await stub.listen(Number(process.env.K2_API_PORT));
    // Compile the destination before the click so Next dev's first-build HMR cannot interrupt navigation.
    const warm = await fetch(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}/orders?order=order-main`, { signal: AbortSignal.timeout(120_000) });
    await warm.text();
    await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
    await page.goto(pagePath);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    const table = page.getByRole('article', { name: locale === 'ar' ? 'طاولة 1' : 'Table 1', exact: true });
    await table.getByRole('button', { name: locale === 'ar' ? 'عرض الجلسة' : 'View session' }).click();
    const drawer = page.locator('[aria-labelledby="session-drawer-title"]');
    await drawer.locator('[data-ready-order="true"]').getByRole('link', {
      name: locale === 'ar' ? 'عرض تفاصيل الطلب' : 'View order details',
    }).click();
    // The first navigation also compiles the Orders route in the dev-server harness.
    await expect(page).toHaveURL(`${process.env.K2_WEB_ORIGIN}/staff/restaurants/${RESTAURANT_ID}/orders?view=handoff&branch=${session.branch.id}&order=order-main`, { timeout: 60_000 });
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    if (width === 1920) {
      await expect(page.locator('[data-order-id="order-main"]')).toHaveAttribute('aria-current', 'true');
    } else {
      await expect(page.getByTestId('handoff-focus-bar')).toBeVisible();
    }
    const orderDetail = width === 1920 ? page.getByTestId('order-detail-pane') : page.getByRole('dialog');
    await expect(orderDetail.getByText('Navigation fixture meal', { exact: true })).toBeVisible();
    expect(reads).toContain(base);
    expect(reads).toContain(`${base}/order-main`);
    expect(stub.mutations()).toEqual([]);
  });
}
