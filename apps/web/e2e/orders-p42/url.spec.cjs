/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// `?view=handoff&order=` deep links, validation and browser history.
const { test, expect } = require('@playwright/test');
const {
  openOrders, openHandoff, openDetail, detailOf, card, closeDetail, handoffTab, viewTab, queue, msg, BRANCH_MAIN, BRANCH_OTHER, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const detailReads = () => stub.state.calls.filter((call) => call.method === 'GET' && /\/orders\/[^/]+$/.test(call.path));
const selected = (page, id) => expect(card(page, id)).toHaveAttribute('aria-current', 'true');
const emptyPane = (page) => page.getByRole('heading', { name: msg('en', 'orders.split.emptyTitle'), exact: true });

test('1 en: a valid deep link opens Handoff mode with that order selected', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: '?view=handoff&order=order-ready-2' }));
  await selected(page, 'order-ready-2');
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();
  await expect(handoffTab(page)).toHaveAttribute('aria-pressed', 'true');
  expect(detailReads().map((call) => call.path.split('/').pop())).toEqual(['order-ready-2']);
});

test('2 en: opening, switching and closing orders is browser history; Back / Forward replay it', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await expect(viewTab(page, 'active')).toHaveAttribute('aria-pressed', 'true');

  await handoffTab(page).click();
  await expect(page).toHaveURL(/\/orders\?view=handoff$/);
  await expect(queue(page)).toBeVisible();
  await card(page, 'order-ready-1').click();
  await expect(page).toHaveURL(/view=handoff&order=order-ready-1$/);
  await selected(page, 'order-ready-1');
  await card(page, 'order-ready-2').click();
  await expect(page).toHaveURL(/view=handoff&order=order-ready-2$/);
  await selected(page, 'order-ready-2');
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/view=handoff&order=order-ready-1$/);
  await selected(page, 'order-ready-1');
  await expect(card(page, 'order-ready-2')).not.toHaveAttribute('aria-current', 'true');
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/orders\?view=handoff$/);
  await expect(emptyPane(page)).toBeVisible();
  await expect(card(page, 'order-ready-1')).not.toHaveAttribute('aria-current', 'true');

  await page.goBack(); // out of Handoff mode: the normal Active view again
  await expect(page).toHaveURL(/\/orders$/);
  await expect(queue(page)).toHaveCount(0);
  await expect(viewTab(page, 'active')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'order-pending-1')).toBeVisible();

  await page.goForward();
  await expect(queue(page)).toBeVisible();
  await expect(emptyPane(page)).toBeVisible();
  await page.goForward();
  await selected(page, 'order-ready-1');
  await page.goForward();
  await selected(page, 'order-ready-2');
  await expect(page).toHaveURL(/view=handoff&order=order-ready-2$/);
});

test('3 en: closing the detail removes `order` from the URL, and Back reopens it', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-3');
  await expect(page).toHaveURL(/view=handoff&order=order-ready-3$/);
  await closeDetail(page).click();
  await expect(page).toHaveURL(/\/orders\?view=handoff$/);
  await expect(emptyPane(page)).toBeVisible();
  // Focus returns to the card that opened it.
  await expect(card(page, 'order-ready-3')).toBeFocused();
  await page.goBack();
  await selected(page, 'order-ready-3');
});

test('4 en: leaving Handoff mode through a tab closes its order; the Active view then opens nothing', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: '?view=handoff&order=order-ready-1' }));
  await selected(page, 'order-ready-1');
  await viewTab(page, 'active').click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByTestId('order-detail-pane').getByText('Koshari', { exact: true })).toHaveCount(0);
  await expect(emptyPane(page)).toBeVisible();
});

test('5 en: malformed, repeated and path-like order ids open nothing and never reach the API', async ({ page, context }) => {
  for (const bad of ['..%2F..%2Fsecrets', 'a%2Fb', '%3Cscript%3E', 'x'.repeat(65), 'order-ready-1&order=order-ready-2']) {
    ({ stub } = await openHandoff(page, context, { search: `?view=handoff&order=${bad}` }));
    await expect(page.getByText(msg('en', 'orders.handoff.invalidOrder'))).toBeVisible();
    await expect(emptyPane(page)).toBeVisible();
    expect(detailReads()).toEqual([]);
    await expect(page.locator('button[data-order-id][aria-current="true"]')).toHaveCount(0); // no card selected
    await stub.close();
    stub = null;
  }
});

test('6 en: `view` other than exactly one `handoff` is ignored (normal Orders view); the Dashboard `?order=` deep link is untouched', async ({ page, context }) => {
  for (const search of ['?view=Handoff', '?view=bogus', '?view=handoff&view=handoff']) {
    ({ stub } = await openOrders(page, context, { search }));
    await expect(queue(page)).toHaveCount(0);
    await expect(viewTab(page, 'active')).toHaveAttribute('aria-pressed', 'true');
    await stub.close();
    stub = null;
  }
  // Outside Handoff mode `?order=` keeps opening that order's detail as before (Dashboard deep link).
  ({ stub } = await openOrders(page, context, { search: '?order=order-pending-1' }));
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();
  await expect(queue(page)).toHaveCount(0);
});

test('7 en: an unknown or out-of-scope order id shows the read failure with Retry, discloses nothing, and Close clears the URL', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: '?view=handoff&order=order-does-not-exist' }));
  const pane = page.getByTestId('order-detail-pane');
  await expect(pane.getByText(msg('en', 'orders.detailLoadFailed'))).toBeVisible();
  await expect(pane.getByText('Koshari')).toHaveCount(0);
  await pane.getByRole('button', { name: msg('en', 'common.close'), exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?view=handoff$/);
  await stub.close();

  // An order of a Branch this member is not authorized for answers 404 as well.
  ({ stub } = await openHandoff(page, context, { search: '?view=handoff&order=order-ready-delivery-2', branches: [BRANCH_MAIN] }));
  await expect(page.getByTestId('order-detail-pane').getByText(msg('en', 'orders.detailLoadFailed'))).toBeVisible();
  await expect(page.getByText('Hana Said')).toHaveCount(0);
  await expect(card(page, 'order-ready-delivery-2')).toHaveCount(0);
});

test('8 en: switching Branch closes an order of the other Branch and the URL follows', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: '?view=handoff&order=order-ready-delivery-2' }));
  await selected(page, 'order-ready-delivery-2');
  await page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true }).selectOption(BRANCH_MAIN.id);
  await expect(page).toHaveURL(new RegExp(`/orders\\?view=handoff&branch=${BRANCH_MAIN.id}$`));
  await expect(emptyPane(page)).toBeVisible();
  await expect(card(page, 'order-ready-delivery-2')).toHaveCount(0);
  await expect(card(page, 'order-ready-1')).toBeVisible();
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('5'); // Main Branch only
  await page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true }).selectOption(BRANCH_OTHER.id);
  await expect(card(page, 'order-ready-delivery-2')).toBeVisible();
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('1');
  await expect(page.getByTestId('handoff-count-OUT_FOR_DELIVERY')).toHaveText('0');
  await shot(page, 'branch', 'en', 1365);
});
