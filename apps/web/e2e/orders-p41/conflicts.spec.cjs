/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI behaviour of the handoff write against the stub; Backend rules are not evidenced here.
const { test, expect } = require('@playwright/test');
const {
  openOrders, openDetail, detailOf, actionButton, afterFirstPatch, isListRead, isDetailRead, firePoll, clickTwice,
  msg, rx, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const served = (locale) => msg(locale, 'orders.action.markServed');

/** Scenario 1 (and its Arabic variant): another waiter serves the order first -> ORDER_INVALID_TRANSITION. */
for (const [locale, width] of [['en', 1365], ['ar', 1365]]) {
  test(`1 ${locale}: concurrent waiter -> invalid transition is explained, re-read, never replayed`, async ({ page, context }) => {
    ({ stub } = await openOrders(page, context, { locale, width }));
    await openDetail(page, 'order-ready-1', locale);
    const detail = detailOf(page);
    const button = actionButton(page, served(locale));
    await expect(button).toBeEnabled();

    stub.moveExternally('order-ready-1', 'SERVED'); // the other waiter, before this one taps
    // Keep the authoritative re-reads pending (detail AND list) so the interim state is observable; both are held
    // for well under the 10s client read timeout.
    stub.hold('detail:order-ready-1');
    stub.hold('list');
    await button.click();

    // The Backend validates the transition before expectedStatus: the answer is INVALID_TRANSITION, not STATUS_CHANGED.
    await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 409, code: 'ORDER_INVALID_TRANSITION' });
    await expect(detail.getByText(rx(locale, 'orders.recovery.conflict'))).toBeVisible();
    await expect(button).toBeDisabled(); // blocked until the read lands
    await expect.poll(() => stub.parkedCount('detail:order-ready-1')).toBe(1);
    await expect.poll(() => stub.parkedCount('list')).toBe(1);
    await shot(page, 'conflict', locale, width);

    stub.release('detail:order-ready-1');
    stub.release('list');
    await expect(detail.getByText(rx(locale, 'orders.transitionStale'))).toBeVisible();
    await expect(button).toHaveCount(0); // no stale action for a SERVED order
    await expect(detail.getByText(msg(locale, 'orders.status.SERVED'), { exact: true }).first()).toBeVisible();

    // Authoritative state was re-read AFTER the failed PATCH: the detail and the list.
    const later = afterFirstPatch(stub);
    expect(later.some((call) => isDetailRead(call, 'order-ready-1'))).toBe(true);
    expect(later.some(isListRead)).toBe(true);
    // No automatic replay, not even after a poll.
    await firePoll(page);
    await page.waitForTimeout(1000);
    expect(stub.mutations()).toHaveLength(1);
  });
}

/** Scenario 2a: ORDER_STATUS_CHANGED reached for real: Cancel is valid from ACCEPTED and from PREPARING. */
test('2a en: stale expectedStatus -> ORDER_STATUS_CHANGED with the current status, state re-read, no replay', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-accepted-1');
  const detail = detailOf(page);
  await expect(actionButton(page, 'Start preparing')).toBeEnabled();
  const cancel = actionButton(page, 'Cancel');

  stub.moveExternally('order-accepted-1', 'PREPARING'); // another waiter / the kitchen moved it on
  stub.hold('detail:order-accepted-1');
  stub.hold('list');
  await cancel.click();

  await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 409, code: 'ORDER_STATUS_CHANGED' });
  expect(stub.mutations()[0].body).toEqual({ expectedStatus: 'ACCEPTED', status: 'CANCELLED' });
  await expect(detail.getByText(rx('en', 'orders.recovery.conflict'))).toBeVisible();
  await expect(cancel).toBeDisabled();
  await expect(actionButton(page, 'Start preparing')).toBeDisabled();
  await expect.poll(() => stub.parkedCount('detail:order-accepted-1')).toBe(1);
  await expect.poll(() => stub.parkedCount('list')).toBe(1);

  stub.release('detail:order-accepted-1');
  stub.release('list');
  await expect(detail.getByText(rx('en', 'orders.transitionStale'))).toBeVisible();
  await expect(actionButton(page, 'Start preparing')).toHaveCount(0); // the stale ACCEPTED action is gone
  await expect(actionButton(page, 'Mark ready')).toBeEnabled(); // actions of the real (PREPARING) state
  const later = afterFirstPatch(stub);
  expect(later.some((call) => isDetailRead(call, 'order-accepted-1'))).toBe(true);
  expect(later.some(isListRead)).toBe(true);
  await firePoll(page);
  await page.waitForTimeout(1000);
  expect(stub.mutations()).toHaveLength(1);
});

/** Scenario 2b: STATUS_CHANGED but the order is back where it was: simply the latest state, no stale-looking warning. */
test('2b en: STATUS_CHANGED with an unchanged order -> re-read, notice cleared, action usable again, one PATCH', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-ready-1');
  const detail = detailOf(page);
  const button = actionButton(page, served('en'));
  stub.state.mutation = { status: 409, commit: false };
  stub.hold('detail:order-ready-1');
  stub.hold('list');
  await button.click();

  await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 409, code: 'ORDER_STATUS_CHANGED' });
  await expect(detail.getByText(rx('en', 'orders.recovery.conflict'))).toBeVisible();
  await expect(button).toBeDisabled();
  stub.release('detail:order-ready-1');
  stub.release('list');
  await expect(button).toBeEnabled(); // read landed: still READY, so the step is available again
  await expect(detail.getByText(rx('en', 'orders.recovery.conflict'))).toHaveCount(0);
  await expect(detail.getByText(rx('en', 'orders.transitionStale'))).toHaveCount(0);
  expect(afterFirstPatch(stub).some(isListRead)).toBe(true);
  await firePoll(page);
  await page.waitForTimeout(1000);
  expect(stub.mutations()).toHaveLength(1); // the user, not the app, decides to try again
});

/** Scenario 6: two rapid taps send exactly one write, also while the first is still pending. */
test('6 en: double tap -> exactly one PATCH (pending and settled)', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-ready-1');
  const button = actionButton(page, served('en'));
  stub.hold('mutation');
  await clickTwice(button);
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
  await expect(button).toBeDisabled();
  await clickTwice(button).catch(() => {}); // a disabled button ignores clicks; nothing may leak through
  await page.waitForTimeout(500);
  expect(stub.mutations()).toHaveLength(1);
  stub.release('mutation');
  await expect(button).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(stub.mutations()).toHaveLength(1);
});

test('6 en: dblclick on a fresh order -> exactly one PATCH', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-ready-2');
  await actionButton(page, served('en')).dblclick();
  await expect.poll(() => stub.mutations()[0]?.answer).toMatchObject({ status: 200 });
  await page.waitForTimeout(500);
  expect(stub.mutations()).toHaveLength(1);
});
