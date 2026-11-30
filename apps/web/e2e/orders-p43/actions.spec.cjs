/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// The primary action in One-task Focus: the one guarded write, double taps, stale gestures, changes made by someone
// else, 4.1 recovery, read-only access and type-aware delivery steps.
const { test, expect } = require('@playwright/test');
const {
  openPhone, enterFocus, focusLayer, previousButton, nextButton, primary, positionText, notice, focusedId, firePoll,
  clickTwice, msg, rx, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const label = (key) => msg('en', `orders.action.${key}`);
const SETTLE = 1000; // a little over the 800 ms pause

test('1 en: DINE_IN READY -> SERVED is one PATCH with expectedStatus; a double tap sends one', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(SETTLE); // the pause after opening
  await expect(primary(page)).toHaveText(label('markServed'));
  await expect(primary(page)).toBeEnabled();
  await clickTwice(primary(page));
  await expect.poll(() => stub.mutations().length).toBe(1);
  await page.waitForTimeout(500);
  expect(stub.mutations()).toHaveLength(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'SERVED' });
  // The screen stays on the same order, now Served, out of the queue; nothing jumped to another order.
  expect(focusedId(page)).toBe('order-ready-1');
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.notInQueue'));
  await expect(primary(page)).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0); // the person's own change needs no explanation
  await shot(page, 'served', 'en', 390);
});

test('2 en: the action of a newly opened order is paused briefly: a late tap cannot hit it', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(SETTLE);
  await nextButton(page).click();
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-1');
  await expect(primary(page)).toBeVisible(); // the new order's action is drawn ...
  await expect(primary(page)).toBeDisabled(); // ... but paused
  await primary(page).evaluate((element) => element.click()); // a tap meant for the previous order
  await page.waitForTimeout(150);
  expect(stub.mutations()).toEqual([]);
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeEnabled();
});

test('3 en: DELIVERY READY -> OUT_FOR_DELIVERY -> SERVED; the second step is paused after the first and never skipped', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-delivery-1');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toHaveText(label('outForDelivery')); // never "Mark delivered" straight from READY
  await primary(page).click();
  await expect.poll(() => stub.mutations().length).toBe(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'OUT_FOR_DELIVERY' });
  await expect(primary(page)).toHaveText(label('markDelivered'));
  await expect(positionText(page)).toContainText(msg('en', 'orders.handoff.group.OUT_FOR_DELIVERY'));
  // The new action sits where the old one was: a second tap of the same gesture must not deliver it.
  await expect(primary(page)).toBeDisabled();
  await primary(page).evaluate((element) => element.click());
  await page.waitForTimeout(150);
  expect(stub.mutations()).toHaveLength(1);
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeEnabled();
  await primary(page).click();
  await expect.poll(() => stub.mutations().length).toBe(2);
  expect(stub.mutations()[1].body).toEqual({ expectedStatus: 'OUT_FOR_DELIVERY', status: 'SERVED' });
  expect(focusedId(page)).toBe('order-ready-delivery-1');
});

test('4 en: PICKUP wording ("Mark picked up") and OUT_FOR_DELIVERY "Mark delivered" are type-aware', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-pickup-1');
  await expect(primary(page)).toHaveText(label('markPickedUp'));
  await nextButton(page).click(); // delivery-2
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-2');
  await expect(primary(page)).toHaveText(label('outForDelivery'));
  await page.waitForTimeout(SETTLE);
  await nextButton(page).click(); // ready-3
  await expect.poll(() => focusedId(page)).toBe('order-ready-3');
  await page.waitForTimeout(SETTLE);
  await nextButton(page).click(); // ofd-1
  await expect.poll(() => focusedId(page)).toBe('order-ofd-1');
  await expect(primary(page)).toHaveText(label('markDelivered'));
  expect(stub.mutations()).toEqual([]);
});

test('5 en: someone else serves the focused order -> it stays, the change is explained, nothing else is enabled until the person chooses', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-2');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeEnabled();
  stub.moveExternally('order-ready-2', 'SERVED');
  await firePoll(page);
  await expect(notice(page)).toContainText(msg('en', 'orders.focus.changedDone', { status: msg('en', 'orders.status.SERVED') }));
  await shot(page, 'changed-done', 'en', 390);
  // Still the same order: same URL, same identity, no action on it, no jump to a neighbour.
  expect(focusedId(page)).toBe('order-ready-2');
  await expect(focusLayer(page).getByRole('heading', { name: msg('en', 'orders.card.table', { number: 2 }) })).toBeVisible();
  await expect(primary(page)).toHaveCount(0);
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.notInQueue'));
  await firePoll(page);
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-2');
  expect(stub.mutations()).toEqual([]);

  // The person chooses: Next lands on the order that followed it, whose action is paused for a moment.
  await nextButton(page).click();
  await expect.poll(() => focusedId(page)).toBe('order-ready-pickup-1');
  await expect(notice(page)).toHaveCount(0);
  await expect(primary(page)).toBeDisabled();
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeEnabled();
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 3, total: 6 }));
  expect(stub.mutations()).toEqual([]);
});

test('6 en: someone else moves the focused delivery on -> explained, its new action waits for Continue', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-delivery-1');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toHaveText(label('outForDelivery'));
  stub.moveExternally('order-ready-delivery-1', 'OUT_FOR_DELIVERY');
  await firePoll(page);
  await expect(notice(page)).toContainText(msg('en', 'orders.focus.changedAction', { status: msg('en', 'orders.status.OUT_FOR_DELIVERY') }));
  await expect(primary(page)).toHaveText(label('markDelivered'));
  await expect(primary(page)).toBeDisabled();
  await primary(page).evaluate((element) => element.click()); // a tap meant for "Out for delivery"
  await page.waitForTimeout(200);
  expect(stub.mutations()).toEqual([]);
  await firePoll(page); // polling does not release it
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeDisabled();
  await notice(page).getByRole('button', { name: msg('en', 'orders.focus.continue'), exact: true }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(primary(page)).toBeEnabled();
  await primary(page).click();
  await expect.poll(() => stub.mutations().length).toBe(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'OUT_FOR_DELIVERY', status: 'SERVED' });
});

test('7 en: polling keeps the focused order\'s identity while the queue changes around it', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-2');
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 3, total: 7 }));
  const detailReadsBefore = stub.reads(/\/orders\/[^/?]+$/).length;
  // The kitchen finishes two orders placed AFTER the focused one (21 and 3 minutes ago): they queue behind it.
  stub.moveExternally('order-accepted-1', 'READY'); // 21 min: after the focused order
  stub.moveExternally('order-pending-1', 'READY'); // 3 min: last of READY
  await firePoll(page);
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 3, total: 9 }));
  expect(focusedId(page)).toBe('order-ready-2');
  await expect(focusLayer(page).getByRole('heading', { name: msg('en', 'orders.card.table', { number: 2 }) })).toBeVisible();
  // An order that slots in BEFORE it moves its position, never the focus.
  stub.state.orders.push(stubOrder('order-ready-old', 70));
  await firePoll(page);
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 4, total: 10 }));
  expect(focusedId(page)).toBe('order-ready-2');
  await expect(primary(page)).toBeEnabled();
  expect(stub.reads(/\/orders\/[^/?]+$/).length).toBe(detailReadsBefore); // polls read the list, not other orders
  expect(stub.mutations()).toEqual([]);
});

test('8 en: 4.1 recovery in focus -- a concurrent waiter: explained, re-read, one PATCH, no stale action', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(SETTLE);
  stub.moveExternally('order-ready-1', 'SERVED');
  stub.hold('detail:order-ready-1');
  stub.hold('list');
  await primary(page).click();
  await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 409, code: 'ORDER_INVALID_TRANSITION' });
  await expect(focusLayer(page).getByText(rx('en', 'orders.recovery.conflict'))).toBeVisible();
  await expect(primary(page)).toBeDisabled();
  await shot(page, 'conflict', 'en', 390);
  stub.release('detail:order-ready-1');
  stub.release('list');
  await expect(focusLayer(page).getByText(rx('en', 'orders.transitionStale'))).toBeVisible();
  await expect(primary(page)).toHaveCount(0);
  expect(focusedId(page)).toBe('order-ready-1');
  await firePoll(page);
  await page.waitForTimeout(800);
  expect(stub.mutations()).toHaveLength(1);
});

test('9 en: 4.1 recovery in focus -- unknown outcome keeps the action blocked and is never replayed', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(SETTLE);
  stub.state.mutation = { status: 503, commit: false };
  stub.hold('list');
  stub.hold('detail:order-ready-1');
  await primary(page).click();
  await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(503);
  await expect(primary(page)).toBeDisabled();
  await expect(focusLayer(page).getByText(rx('en', 'orders.recovery.checking'))).toBeVisible();
  stub.release('list');
  stub.release('detail:order-ready-1');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeDisabled(); // still unconfirmed: a read that merely shows the same status does not release it
  await firePoll(page);
  await page.waitForTimeout(500);
  expect(stub.mutations()).toHaveLength(1);
});

for (const permissions of [['orders.view'], ['orders.view', 'kitchen.update']]) {
  test(`10 en: read-only (${permissions.join(', ')}) -- focus, navigation and details work, no action, no PATCH`, async ({ page, context }) => {
    ({ stub } = await openPhone(page, context, { permissions }));
    await enterFocus(page, 'order-ready-pickup-1');
    await expect(primary(page)).toHaveCount(0);
    await expect(focusLayer(page).getByText(msg('en', 'orders.detail.noActionForYou'))).toBeVisible();
    await nextButton(page).click();
    await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-2');
    await expect(primary(page)).toHaveCount(0);
    await expect(previousButton(page)).toBeEnabled();
    expect(stub.mutations()).toEqual([]);
  });
}

function stubOrder(id, minutesAgo) {
  const { makeOrder } = require('./helpers.cjs').stubApi;
  return makeOrder({ id, status: 'READY', minutesAgo, table: { id: `table-main-${id}`, tableNumber: '9' } });
}
