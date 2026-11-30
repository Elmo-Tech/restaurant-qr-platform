/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI gating only: it mirrors, never replaces, the Backend permission check.
const { test, expect } = require('@playwright/test');
const { openOrders, openDetail, detailOf, actionButton, msg } = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const label = (key) => msg('en', `orders.action.${key}`);
const ANY_ACTION = /Mark |Out for delivery|Accept|Reject|Cancel|Start preparing|Reopen/;

/** Scenario 11a */
test('11a en: orders.view only -> no action buttons on any order and no PATCH', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, { permissions: ['orders.view'] }));
  for (const id of ['order-ready-1', 'order-ready-pickup-1', 'order-ready-delivery-1', 'order-ofd-1', 'order-accepted-1', 'order-pending-1']) {
    await openDetail(page, id);
    await expect(detailOf(page).getByRole('button', { name: ANY_ACTION })).toHaveCount(0);
  }
  expect(stub.mutations()).toEqual([]);
});

/** Scenario 11b */
test('11b en: orders.markServed -> type-aware actions only for the allowed type/status', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, { permissions: ['orders.view', 'orders.markServed'] }));
  const only = async (id, expected) => {
    await openDetail(page, id);
    const buttons = detailOf(page).getByRole('button', { name: ANY_ACTION });
    await expect(buttons).toHaveCount(expected.length);
    for (const name of expected) await expect(actionButton(page, name)).toBeEnabled();
  };
  await only('order-ready-1', [label('markServed')]); // DINE_IN READY
  await only('order-ready-pickup-1', [label('markPickedUp')]); // PICKUP READY: never "Mark served"
  await only('order-ready-delivery-1', [label('outForDelivery')]); // DELIVERY READY: never Served / Delivered directly
  await only('order-ofd-1', [label('markDelivered')]); // OUT_FOR_DELIVERY
  await only('order-accepted-1', []); // other roles' steps
  await only('order-pending-1', []);
  expect(stub.mutations()).toEqual([]);

  // The DELIVERY hop is real: Out for delivery first, then Mark delivered.
  await openDetail(page, 'order-ready-delivery-1');
  await actionButton(page, label('outForDelivery')).click();
  await expect(actionButton(page, label('markDelivered'))).toBeEnabled();
  await expect(actionButton(page, label('outForDelivery'))).toHaveCount(0);
  expect(stub.mutations()).toHaveLength(1);
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'READY', status: 'OUT_FOR_DELIVERY' });
});
