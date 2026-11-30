/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Retained (stale) React click handlers across REAL polling updates, following the Kitchen K3 regression pattern: a
// later locator click would call the newest handler, so the handler a screen was drawn with is kept and invoked later.
const { test, expect } = require('@playwright/test');
const {
  openPhone, enterFocus, nextButton, previousButton, primary, positionText, notice, focusedId, msg,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const SETTLE = 1000;
const REAL_POLL = 20_000; // the workspace polls every 10 s while the tab is visible; no manual poll here
const position = (n, total) => msg('en', 'orders.focus.position', { position: n, total });
const continueButton = (page) => notice(page).getByRole('button', { name: msg('en', 'orders.focus.continue'), exact: true });

/** Keeps the click closure React rendered into the button, under `name`. */
function retain(page, locator, name) {
  return locator.evaluate((button, key) => {
    const propsKey = Object.keys(button).find((candidate) => candidate.startsWith('__reactProps$'));
    if (!propsKey || typeof button[propsKey].onClick !== 'function') throw new Error('Rendered click handler not found');
    window.__stale = window.__stale || {};
    window.__stale[key] = button[propsKey].onClick;
  }, name);
}
const invoke = (page, name) => page.evaluate((key) => window.__stale[key]({ preventDefault() {}, stopPropagation() {} }), name);

test('1 en: a stale Continue cannot acknowledge a newer notice, and does not clear it', async ({ page, context }) => {
  test.setTimeout(120_000);
  ({ stub } = await openPhone(page, context, { freezePoll: false }));
  await enterFocus(page, 'order-ready-delivery-1');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toHaveText(msg('en', 'orders.action.outForDelivery'));

  // Real poll 1: someone else sends the delivery out -> notice 1 with its Continue.
  stub.moveExternally('order-ready-delivery-1', 'OUT_FOR_DELIVERY');
  await expect(notice(page)).toContainText(msg('en', 'orders.focus.changedAction', { status: msg('en', 'orders.status.OUT_FOR_DELIVERY') }), { timeout: REAL_POLL });
  await expect(primary(page)).toHaveText(msg('en', 'orders.action.markDelivered'));
  await expect(primary(page)).toBeDisabled();
  await retain(page, continueButton(page), 'continue1'); // the handler notice 1 was drawn with

  // Real poll 2, without acknowledging notice 1: it changes again -> a NEWER notice (new generation).
  stub.moveExternally('order-ready-delivery-1', 'READY');
  await expect(notice(page)).toContainText(msg('en', 'orders.focus.changedAction', { status: msg('en', 'orders.status.READY') }), { timeout: REAL_POLL });
  await expect(primary(page)).toHaveText(msg('en', 'orders.action.outForDelivery'));
  await expect(primary(page)).toBeDisabled();

  // The stale Continue must neither release the newer hold nor clear the newer notice.
  await invoke(page, 'continue1');
  await page.waitForTimeout(300);
  await expect(notice(page)).toContainText(msg('en', 'orders.focus.changedAction', { status: msg('en', 'orders.status.READY') }));
  await expect(primary(page)).toBeDisabled();
  expect(stub.mutations()).toEqual([]);

  // The Continue on screen now is bound to the displayed notice and works.
  await continueButton(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(primary(page)).toBeEnabled();
  expect(stub.mutations()).toEqual([]);
});

test('2 en: a stale Next / Previous cannot move a newer focused selection', async ({ page, context }) => {
  test.setTimeout(120_000);
  ({ stub } = await openPhone(page, context, { freezePoll: false }));
  await enterFocus(page, 'order-ready-2'); // position 3 of 7: Previous = delivery-1, Next = pickup-1
  await page.waitForTimeout(SETTLE);
  await expect(positionText(page)).toContainText(position(3, 7));
  await retain(page, nextButton(page), 'nextFromReady2');
  await retain(page, previousButton(page), 'previousFromReady2');

  await previousButton(page).click(); // the person moves on: delivery-1 is the newer selection
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-1');
  await page.waitForTimeout(SETTLE);

  // A real poll changes the queue around the focused order.
  stub.moveExternally('order-accepted-1', 'READY');
  await expect(positionText(page)).toContainText(position(2, 8), { timeout: REAL_POLL });
  expect(focusedId(page)).toBe('order-ready-delivery-1');

  await invoke(page, 'nextFromReady2'); // would have opened pickup-1
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-delivery-1');
  await expect(positionText(page)).toContainText(position(2, 8));
  await invoke(page, 'previousFromReady2'); // would have re-opened delivery-1 / re-aimed the settle pause
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-delivery-1');
  await expect(primary(page)).toBeEnabled(); // no new pause was started by a rejected handler

  // And the other way: handlers drawn for delivery-1 cannot move the selection once it is on ready-2.
  await retain(page, previousButton(page), 'previousFromDelivery1');
  await retain(page, nextButton(page), 'nextFromDelivery1');
  await nextButton(page).click();
  await expect.poll(() => focusedId(page)).toBe('order-ready-2');
  await page.waitForTimeout(SETTLE);
  await invoke(page, 'previousFromDelivery1'); // would have opened ready-1
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-2');
  await invoke(page, 'nextFromDelivery1'); // would have opened ready-2 again from delivery-1's position
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-2');

  // A -> B -> A: the same ID is focused again, but this is a newer selection. The retained
  // handlers from the first visit must not navigate it, even after a real poll and settling.
  await invoke(page, 'nextFromReady2');
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-2');
  await invoke(page, 'previousFromReady2');
  await page.waitForTimeout(500);
  expect(focusedId(page)).toBe('order-ready-2');
  expect(stub.mutations()).toEqual([]);
});

test('3 en: a retained primary-action handler for another order or status sends nothing', async ({ page, context }) => {
  test.setTimeout(120_000);
  ({ stub } = await openPhone(page, context, { freezePoll: false }));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(SETTLE);
  await retain(page, primary(page), 'serveReady1'); // "Mark served" drawn for ready-1 while READY
  await nextButton(page).click();
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-1');
  await page.waitForTimeout(SETTLE);
  await expect(primary(page)).toBeEnabled();
  await invoke(page, 'serveReady1'); // the next order is focused and enabled: this must not act on it
  await page.waitForTimeout(500);
  expect(stub.mutations()).toEqual([]);

  // Same order, but its status moved on under a real poll: the old button's handler is for READY, not for OFD.
  await retain(page, primary(page), 'outForDeliveryFromReady');
  stub.moveExternally('order-ready-delivery-1', 'OUT_FOR_DELIVERY');
  await expect(notice(page)).toBeVisible({ timeout: REAL_POLL });
  await continueButton(page).click();
  await expect(primary(page)).toBeEnabled();
  await invoke(page, 'outForDeliveryFromReady');
  await page.waitForTimeout(500);
  expect(stub.mutations()).toEqual([]);
});
