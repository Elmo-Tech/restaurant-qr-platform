/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Handoff transitions go through the existing split detail and the existing guarded mutation path.
const { test, expect } = require('@playwright/test');
const {
  openHandoff, openDetail, detailOf, card, actionButton, group, groupIds, cardOf, firePoll, msg, rx, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const action = (key) => msg('en', `orders.action.${key}`);

test('1 en: DINE_IN READY -> SERVED from the split detail, one guarded PATCH, the order leaves the queue', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await expect(page.getByTestId('order-detail-pane')).toBeVisible(); // split: the queue and the detail side by side
  await openDetail(page, 'order-ready-1');
  await expect(detailOf(page).getByRole('button', { name: /Mark |Out for delivery/ })).toHaveCount(1);
  await actionButton(page, action('markServed')).click();
  await expect.poll(() => stub.mutations().length).toBe(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'SERVED' });
  await expect(card(page, 'order-ready-1')).toHaveCount(0);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('5');
  // The detail stays open on the result instead of vanishing.
  await expect(detailOf(page).getByText(msg('en', 'orders.status.SERVED'), { exact: true }).first()).toBeVisible();
  await expect(actionButton(page, action('markServed'))).toHaveCount(0);
});

test('2 en: PICKUP READY -> SERVED ("Mark picked up")', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-pickup-1');
  await actionButton(page, action('markPickedUp')).click();
  await expect.poll(() => stub.mutations().length).toBe(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'SERVED' });
  await expect(card(page, 'order-ready-pickup-1')).toHaveCount(0);
});

test('3 en: DELIVERY READY -> OUT_FOR_DELIVERY -> SERVED; the order moves between groups and never skips a step', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-delivery-1');
  // From READY only the first hop is offered: never "Mark delivered" / "Mark served" directly.
  await expect(actionButton(page, action('markDelivered'))).toHaveCount(0);
  await expect(actionButton(page, action('markServed'))).toHaveCount(0);
  await actionButton(page, action('outForDelivery')).click();
  await expect.poll(() => stub.mutations().length).toBe(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'OUT_FOR_DELIVERY' });

  // It now sits in the OUT_FOR_DELIVERY group, in createdAt order (55 min, then 33 min).
  await expect.poll(() => groupIds(page, 'OUT_FOR_DELIVERY')).toEqual(['order-ofd-1', 'order-ready-delivery-1']);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('5');
  await expect(page.getByTestId('handoff-count-OUT_FOR_DELIVERY')).toHaveText('2');
  await expect(actionButton(page, action('markDelivered'))).toBeEnabled();
  await shot(page, 'delivery-out', 'en', 1365);

  await actionButton(page, action('markDelivered')).click();
  await expect.poll(() => stub.mutations().length).toBe(2);
  expect(stub.mutations()[1].body).toEqual({ expectedStatus: 'OUT_FOR_DELIVERY', status: 'SERVED' });
  await expect(card(page, 'order-ready-delivery-1')).toHaveCount(0);
  await expect(page.getByTestId('handoff-count-OUT_FOR_DELIVERY')).toHaveText('1');
});

test('4 en: concurrent waiter -> the existing conflict recovery: explained, re-read, one PATCH, no stale action', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-1');
  const button = actionButton(page, action('markServed'));
  stub.moveExternally('order-ready-1', 'SERVED');
  stub.hold('detail:order-ready-1');
  stub.hold('list');
  await button.click();
  await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 409, code: 'ORDER_INVALID_TRANSITION' });
  await expect(detailOf(page).getByText(rx('en', 'orders.recovery.conflict'))).toBeVisible();
  await expect(button).toBeDisabled();
  await shot(page, 'conflict', 'en', 1365);
  stub.release('detail:order-ready-1');
  stub.release('list');
  await expect(detailOf(page).getByText(rx('en', 'orders.transitionStale'))).toBeVisible();
  await expect(button).toHaveCount(0);
  await expect(card(page, 'order-ready-1')).toHaveCount(0);
  await firePoll(page);
  await page.waitForTimeout(800);
  expect(stub.mutations()).toHaveLength(1);
});

test('5 en: unknown outcome -> the card says it is being checked, actions stay blocked, the write is never replayed', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-1');
  stub.state.mutation = { status: 503, commit: false };
  stub.hold('list');
  stub.hold('detail:order-ready-1');
  await actionButton(page, action('markServed')).click();
  await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(503);
  await expect(cardOf(page, 'order-ready-1')).toContainText(msg('en', 'orders.handoff.card.checking'));
  await expect(actionButton(page, action('markServed'))).toBeDisabled();
  await shot(page, 'checking', 'en', 1365);
  stub.release('list');
  stub.release('detail:order-ready-1');
  await expect(detailOf(page).getByText(rx('en', 'orders.recovery.stillSame')).or(detailOf(page).getByText(rx('en', 'orders.recovery.checking')))).toBeVisible();
  await expect(actionButton(page, action('markServed'))).toBeDisabled();
  await firePoll(page);
  await page.waitForTimeout(800);
  expect(stub.mutations()).toHaveLength(1);
});

test('6 en: double tap on the handoff action sends exactly one PATCH', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, 'order-ready-2');
  await actionButton(page, action('markServed')).evaluate((element) => { element.click(); element.click(); });
  await expect.poll(() => stub.mutations().length).toBe(1);
  await page.waitForTimeout(600);
  expect(stub.mutations()).toHaveLength(1);
  await expect(group(page, 'READY').locator('button[data-order-id="order-ready-2"]')).toHaveCount(0);
});
