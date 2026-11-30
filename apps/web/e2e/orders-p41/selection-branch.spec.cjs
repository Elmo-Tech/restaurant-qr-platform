/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI behaviour of late reads, selection changes and branch changes around a handoff write.
const { test, expect } = require('@playwright/test');
const {
  openOrders, openDetail, detailOf, card, actionButton, afterFirstPatch, isListRead, firePoll, msg, rx,
  BRANCH_MAIN, BRANCH_OTHER,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const served = msg('en', 'orders.action.markServed');
const refreshButton = (page) => page.getByRole('button', { name: msg('en', 'common.refresh'), exact: true });
const heading = (page, text) => detailOf(page).getByRole('heading', { level: 2, name: text, exact: true });
const branchSelect = (page) => page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true });
const noRecoveryNotice = async (page) => {
  for (const key of ['checking', 'stillSame', 'applied', 'unconfirmed', 'changedElsewhere', 'conflict']) {
    await expect(detailOf(page).getByText(rx('en', `orders.recovery.${key}`))).toHaveCount(0);
  }
  await expect(detailOf(page).getByText(rx('en', 'orders.transitionStale'))).toHaveCount(0);
};

/** Scenario 7a: a list read parked before the write settles lands after success and must not bring the old status back. */
test('7a en: late (stale) list response after a successful write does not restore the old status', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-ready-1');
  const detail = detailOf(page);

  stub.hold('list');
  await refreshButton(page).click(); // answered with the READY snapshot taken now, but parked
  await expect.poll(() => stub.parkedCount('list')).toBe(1);
  await actionButton(page, served).click();
  await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(200);
  await expect(actionButton(page, served)).toHaveCount(0);

  stub.release('list'); // the stale READY list arrives now
  // The write settled while that read was in flight, so a fresh read is requested after it.
  await expect.poll(() => afterFirstPatch(stub).filter(isListRead).length).toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(800);
  await expect(card(page, 'order-ready-1')).toHaveCount(0); // not back in the Active (READY) queue
  await expect(actionButton(page, served)).toHaveCount(0);
  await expect(detail.getByText(msg('en', 'orders.status.SERVED'), { exact: true }).first()).toBeVisible();

  await page.getByRole('group', { name: msg('en', 'orders.viewsLabel') }).getByRole('button', { name: /Completed/ }).click();
  await expect(page.locator('article').filter({ has: card(page, 'order-ready-1') })).toContainText(msg('en', 'orders.status.SERVED'));
  await expect(page.locator('article').filter({ has: card(page, 'order-ready-1') })).not.toContainText(msg('en', 'orders.status.READY'));
});

/** Scenario 7b: a detail response for an order the user already left must not replace the new detail. */
test('7b en: late detail response for an order already left does not replace the open detail', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  stub.hold('detail:order-ready-1');
  await card(page, 'order-ready-1').click(); // its detail read is parked
  await expect.poll(() => stub.parkedCount('detail:order-ready-1')).toBe(1);
  await card(page, 'order-ready-2').click(); // the user moved on
  await expect(heading(page, 'Table 2')).toBeVisible();
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();

  stub.release('detail:order-ready-1'); // the old answer finally arrives
  await page.waitForTimeout(800);
  await expect(heading(page, 'Table 2')).toBeVisible();
  await expect(heading(page, 'Table 1')).toHaveCount(0);
  await expect(actionButton(page, served)).toBeEnabled();
});

/** Scenario 8: switching selection during a pending write. */
test.describe('8 en: selection switch during a pending write', () => {
  async function startPendingOnA(page, context) {
    ({ stub } = await openOrders(page, context, {}));
    await openDetail(page, 'order-ready-1');
    stub.hold('mutation');
    await actionButton(page, served).click();
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    await openDetail(page, 'order-ready-2'); // B
    await expect(heading(page, 'Table 2')).toBeVisible();
    await expect(actionButton(page, served)).toBeEnabled(); // B is its own order: not blocked by A's write
    await noRecoveryNotice(page);
    await openDetail(page, 'order-ready-1'); // back to A before it settles
    await expect(heading(page, 'Table 1')).toBeVisible();
    await expect(actionButton(page, served)).toBeDisabled(); // A's write is still unresolved
  }

  test('write settles with success -> A shows the new status and no READY action; B untouched', async ({ page, context }) => {
    await startPendingOnA(page, context);
    stub.release('mutation');
    await expect(actionButton(page, served)).toHaveCount(0);
    await expect(heading(page, 'Table 1')).toBeVisible();
    await expect(detailOf(page).getByText(msg('en', 'orders.status.SERVED'), { exact: true }).first()).toBeVisible();
    await openDetail(page, 'order-ready-2');
    await expect(actionButton(page, served)).toBeEnabled();
    await noRecoveryNotice(page);
    expect(stub.mutations()).toHaveLength(1);
  });

  test('write outcome unknown -> A shows checking and recovers authoritatively; B never gets A\'s notice', async ({ page, context }) => {
    test.setTimeout(120_000);
    await startPendingOnA(page, context);
    // Park the recovery reads so the "checking" notice stays visible for the assertions.
    stub.hold('detail:order-ready-1');
    stub.hold('list');
    await expect(detailOf(page).getByText(rx('en', 'orders.recovery.checking'))).toBeVisible({ timeout: 25_000 });
    await expect(actionButton(page, served)).toBeDisabled();

    await openDetail(page, 'order-ready-2'); // look at B while A is unresolved
    await expect(heading(page, 'Table 2')).toBeVisible();
    await expect(actionButton(page, served)).toBeEnabled();
    await noRecoveryNotice(page);

    stub.release('detail:order-ready-1');
    stub.release('list');
    await openDetail(page, 'order-ready-1'); // A again: still unresolved, still blocked, notice kept
    await expect(heading(page, 'Table 1')).toBeVisible();
    await expect(detailOf(page).getByText(/not confirmed|Still /).first()).toBeVisible();
    await expect(actionButton(page, served)).toBeDisabled();

    stub.release('mutation'); // the hung write lands on the server late
    await firePoll(page);
    await expect(detailOf(page).getByText(msg('en', 'orders.recovery.applied', { status: msg('en', 'orders.status.SERVED') }))).toBeVisible();
    await expect(actionButton(page, served)).toHaveCount(0);
    await openDetail(page, 'order-ready-2');
    await noRecoveryNotice(page);
    await expect(actionButton(page, served)).toBeEnabled();
    expect(stub.mutations()).toHaveLength(1);
  });
});

/** Scenario 9: branch switching with a pending write and a late list for the old branch. */
test('9 en: branch switch -> detail closes, late old-branch list dropped, pending check resolves on return, no leakage', async ({ page, context }) => {
  test.setTimeout(120_000);
  ({ stub } = await openOrders(page, context, {}));
  await branchSelect(page).selectOption(BRANCH_MAIN.id);
  await expect.poll(() => stub.reads(new RegExp(`branchId=${BRANCH_MAIN.id}`)).length).toBeGreaterThan(0);
  await expect(card(page, 'order-ready-delivery-2')).toHaveCount(0); // Garden order is not in Main's list
  await openDetail(page, 'order-ready-1');

  stub.hold('mutation');
  const tapped = Date.now();
  await actionButton(page, served).click();
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);

  stub.hold(`list:${BRANCH_MAIN.id}`);
  await refreshButton(page).click(); // a Main-branch list read, parked
  await expect.poll(() => stub.parkedCount(`list:${BRANCH_MAIN.id}`)).toBe(1);

  await branchSelect(page).selectOption(BRANCH_OTHER.id);
  await expect(detailOf(page).getByRole('heading', { name: msg('en', 'orders.split.emptyTitle') })).toBeVisible(); // Main order closed
  await expect(card(page, 'order-ready-delivery-2')).toBeVisible();
  await expect(card(page, 'order-ready-1')).toHaveCount(0);

  stub.release(`list:${BRANCH_MAIN.id}`); // the Main list lands late, in the Garden scope
  await page.waitForTimeout(800);
  await expect(card(page, 'order-ready-delivery-2')).toBeVisible();
  await expect(card(page, 'order-ready-1')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Table 1', exact: true })).toHaveCount(0);

  // The write times out while Garden is shown: a pending check for a Main order, which Garden reads cannot answer.
  await page.waitForTimeout(Math.max(0, tapped + 16_500 - Date.now()));
  stub.release('mutation'); // it commits late
  await firePoll(page);
  await page.waitForTimeout(800);
  await expect(page.getByText(rx('en', 'orders.recovery.applied'))).toHaveCount(0);
  await card(page, 'order-ready-delivery-2').click(); // Garden's own order: no leaked notice, own actions
  await expect(heading(page, 'Hana Said')).toBeVisible();
  await noRecoveryNotice(page);
  await expect(actionButton(page, msg('en', 'orders.action.outForDelivery'))).toBeEnabled();

  // Back to Main: a read that covers the Main branch resolves the check.
  await branchSelect(page).selectOption(BRANCH_MAIN.id);
  await expect.poll(() => stub.reads(new RegExp(`branchId=${BRANCH_MAIN.id}`)).length).toBeGreaterThan(2);
  await page.getByRole('group', { name: msg('en', 'orders.viewsLabel') }).getByRole('button', { name: /Completed/ }).click();
  await openDetail(page, 'order-ready-1');
  await expect(detailOf(page).getByText(msg('en', 'orders.recovery.applied', { status: msg('en', 'orders.status.SERVED') }))).toBeVisible();
  await expect(actionButton(page, served)).toHaveCount(0);
  expect(stub.mutations()).toHaveLength(1);
});
