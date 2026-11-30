/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// One-task Focus with the 4.2 Branch-aware browser history, deep links, and the unchanged desktop split.
const { test, expect } = require('@playwright/test');
const {
  openPhone, openHandoff, enterFocus, openDetail, focusLayer, focusBar, nextButton, primary, positionText, focusedId,
  queue, msg, shot, BRANCH_MAIN, BRANCH_OTHER, actionButton,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const ALL = '__all__';
const branchSelect = (page) => page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true });

test('1 en: a deep link opens One-task Focus with its Branch scope; a Branch outside the scope never appears in the sequence', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, { search: `?view=handoff&branch=${BRANCH_OTHER.id}&order=order-ready-delivery-2` }));
  await expect(focusLayer(page)).toBeVisible();
  await expect(focusLayer(page).getByRole('heading', { name: 'Hana Said' })).toBeVisible();
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 1, total: 1 })); // Garden only
  await expect(nextButton(page)).toBeDisabled();
});

test('2 en: Branch-aware history on a phone: queue(All) -> focus -> Back -> Branch B -> Back -> Forward', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-delivery-2'); // a Garden order, scope All
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 5, total: 7 }));
  await page.goBack();
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(branchSelect(page)).toHaveValue(ALL);

  await branchSelect(page).selectOption(BRANCH_MAIN.id); // a history entry of its own
  await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${BRANCH_MAIN.id}$`));
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('5');
  await enterFocus(page, 'order-ready-1');
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 1, total: 6 })); // Main only: 5 READY + 1 OFD

  await page.goBack(); // focus -> the Main queue
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(branchSelect(page)).toHaveValue(BRANCH_MAIN.id);
  await page.goBack(); // -> the All queue (the entry before the Branch change)
  await expect(branchSelect(page)).toHaveValue(ALL);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('6');
  await page.goForward();
  await expect(branchSelect(page)).toHaveValue(BRANCH_MAIN.id);
  await page.goForward(); // -> the focused order again, inside the Main scope
  await expect(focusLayer(page)).toBeVisible();
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 1, total: 6 }));
  expect(focusedId(page)).toBe('order-ready-1');
  await shot(page, 'history', 'en', 390);
});

test('3 en: a delayed detail read after Next or Back never shows the wrong order', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(1000);
  stub.hold('detail:order-ready-delivery-1');
  await nextButton(page).click(); // the read of the next order is delayed
  await expect.poll(() => stub.parkedCount('detail:order-ready-delivery-1')).toBe(1);
  await page.goBack(); // leave focus before it lands
  await expect(focusLayer(page)).toHaveCount(0);
  stub.release('detail:order-ready-delivery-1');
  await page.waitForTimeout(500);
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(page.getByText('Omar Fathy', { exact: true }).first()).toBeVisible(); // only as a queue card
  expect(stub.mutations()).toEqual([]);
});

test('4 en: desktop split is unchanged -- no focus bar, no pause on the action, both delivery steps available at once', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { width: 1365 }));
  await expect(page.getByTestId('order-detail-pane')).toBeVisible();
  await openDetail(page, 'order-ready-delivery-1');
  await expect(focusBar(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const outForDelivery = actionButton(page, msg('en', 'orders.action.outForDelivery'));
  await expect(outForDelivery).toBeEnabled(); // immediately, no settle pause
  await outForDelivery.click();
  const delivered = actionButton(page, msg('en', 'orders.action.markDelivered'));
  await expect(delivered).toBeEnabled(); // immediately
  await expect(queue(page)).toBeVisible();
  expect(stub.mutations()).toHaveLength(1);
  await expect(primary(page)).toHaveCount(1); // the same shared primary button, not a second one
});
