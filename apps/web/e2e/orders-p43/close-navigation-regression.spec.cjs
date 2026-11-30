/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Handoff navigation races against the real Orders workspace and the in-memory API, not Backend authorization.
const { test, expect } = require('@playwright/test');
const {
  openPhone, enterFocus, card, queue, focusLayer, backButton, previousButton, nextButton, primary, positionText,
  focusedId, msg, BRANCH_MAIN, BRANCH_OTHER,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const branchSelect = (page) => page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true });
const search = (page) => new URL(page.url()).search;
const scopedQueue = `?view=handoff&branch=${BRANCH_MAIN.id}`;
const scopedOrder = (id) => `${scopedQueue}&order=${id}`;

for (const locale of ['en', 'ar']) {
  test(`${locale}: closing immediately after opening keeps the queue URL and Back / Forward restore the selection`, async ({ page, context }) => {
    ({ stub } = await openPhone(page, context, { locale, search: scopedQueue }));
    await enterFocus(page, 'order-ready-2');
    // Do not wait for the router's search-param hook after opening: closing in that window is the regression.
    await backButton(page).click();
    await expect(focusLayer(page)).toHaveCount(0);
    await expect.poll(() => search(page)).toBe(scopedQueue);
    await expect(card(page, 'order-ready-2')).toBeFocused();
    await expect(queue(page)).toBeVisible();

    await page.goBack();
    await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-2'));
    await expect(focusLayer(page).getByText('Koshari', { exact: true })).toBeVisible();
    await page.goForward();
    await expect.poll(() => search(page)).toBe(scopedQueue);
    await expect(focusLayer(page)).toHaveCount(0);
    expect(stub.mutations()).toEqual([]);
  });
}

test('Previous / Next replace the focused entry while Back / Forward retain the Branch scope', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, { search: scopedQueue }));
  await enterFocus(page, 'order-ready-1');
  const length = await page.evaluate(() => history.length);
  await nextButton(page).click(); // waits for the real post-open settling guard
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-1');
  await expect(focusLayer(page).getByRole('heading', { name: 'Omar Fathy' })).toBeVisible();
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 2, total: 6 }));
  await previousButton(page).click(); // waits for the post-step guard
  await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-1'));
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 1, total: 6 }));
  expect(await page.evaluate(() => history.length)).toBe(length);

  await backButton(page).click();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(branchSelect(page)).toHaveValue(BRANCH_MAIN.id);
  await page.goBack(); // closing pushed one entry; stepping did not push any
  await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-1'));
  await expect(focusLayer(page).getByText('Koshari', { exact: true })).toBeVisible();
  await page.goBack();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);
  await page.goForward();
  await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-1'));
  await expect(focusLayer(page).getByText('Koshari', { exact: true })).toBeVisible();
  await page.goForward();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);
  expect(stub.mutations()).toEqual([]);
});

test('a scoped deep link can close and replay through Back / Forward without widening its Branch', async ({ page, context }) => {
  const entry = `?view=handoff&branch=${BRANCH_OTHER.id}&order=order-ready-delivery-2`;
  const queueEntry = `?view=handoff&branch=${BRANCH_OTHER.id}`;
  ({ stub } = await openPhone(page, context, { search: entry }));
  await expect(focusLayer(page).getByRole('heading', { name: 'Hana Said' })).toBeVisible();
  await backButton(page).click();
  await expect.poll(() => search(page)).toBe(queueEntry);
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(branchSelect(page)).toHaveValue(BRANCH_OTHER.id);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('1');
  await page.goBack();
  await expect.poll(() => search(page)).toBe(entry);
  await expect(focusLayer(page).getByRole('heading', { name: 'Hana Said' })).toBeVisible();
  await page.goForward();
  await expect.poll(() => search(page)).toBe(queueEntry);
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(branchSelect(page)).toHaveValue(BRANCH_OTHER.id);
  expect(stub.mutations()).toEqual([]);
});

test('closing and reopening during a pending write retains its lock without another PATCH', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, { search: scopedQueue }));
  await enterFocus(page, 'order-ready-1');
  await expect(primary(page)).toBeEnabled();
  stub.hold('mutation');
  await primary(page).click();
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
  await backButton(page).click();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);
  await card(page, 'order-ready-1').click();
  await expect(focusLayer(page).getByText('Koshari', { exact: true })).toBeVisible();
  await expect(primary(page)).toBeDisabled();
  expect(stub.mutations()).toHaveLength(1);
  stub.release('mutation');
  await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(200);
  await expect(primary(page)).toHaveCount(0);
  expect(stub.mutations()).toHaveLength(1);
});

test('a detail response held across Next and closing focus cannot reopen it or change the scoped URL', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, { search: scopedQueue }));
  await enterFocus(page, 'order-ready-1');
  const held = 'detail:order-ready-delivery-1';
  stub.hold(held);
  await nextButton(page).click();
  await expect.poll(() => stub.parkedCount(held)).toBe(1);
  await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-delivery-1'));
  await backButton(page).click();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);

  const response = page.waitForResponse((res) => res.url().endsWith('/orders/order-ready-delivery-1'));
  stub.release(held);
  expect((await response).status()).toBe(200);
  // Let the actual response and React effects run before checking the negative assertion.
  await page.waitForTimeout(300);
  await expect(focusLayer(page)).toHaveCount(0);
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(branchSelect(page)).toHaveValue(BRANCH_MAIN.id);
  await page.goBack();
  await expect.poll(() => search(page)).toBe(scopedOrder('order-ready-delivery-1'));
  await expect(focusLayer(page).getByRole('heading', { name: 'Omar Fathy' })).toBeVisible();
  await page.goForward();
  await expect.poll(() => search(page)).toBe(scopedQueue);
  await expect(focusLayer(page)).toHaveCount(0);
  expect(stub.mutations()).toEqual([]);
});
