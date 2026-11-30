/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Browser history across Branch changes in Handoff mode: Back / Forward must keep the selected order and the Branch
// scope consistent (the open order is always inside the scope the queue shows), including with a delayed detail read.
const { test, expect } = require('@playwright/test');
const {
  openHandoff, openDetail, detailOf, card, queue, msg, BRANCH_MAIN, BRANCH_OTHER, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const ALL = '__all__';
const GARDEN_ORDER = 'order-ready-delivery-2'; // Hana Said, Garden Branch
const MAIN_ORDER = 'order-ready-1'; // table 1, Main Branch
const branchSelect = (page) => page.getByRole('combobox', { name: msg('en', 'orders.filter.branch'), exact: true });
const emptyPane = (page) => page.getByRole('heading', { name: msg('en', 'orders.split.emptyTitle'), exact: true });
const ready = (page) => page.getByTestId('handoff-count-READY');
const detailReads = () => stub.state.calls.filter((call) => call.method === 'GET' && /\/orders\/[^/]+$/.test(call.path));
const waitUrlSettled = () => new Promise((resolve) => setTimeout(resolve, 400));

/** One consistent state: the Branch scope, the selected order (or none) and the queue agree with each other. */
async function expectState(page, { branch, order, count }) {
  await expect(branchSelect(page)).toHaveValue(branch);
  await expect(ready(page)).toHaveText(String(count));
  if (order === null) {
    await expect(emptyPane(page)).toBeVisible();
    await expect(page.locator('button[data-order-id][aria-current="true"]')).toHaveCount(0);
    await expect(page).not.toHaveURL(/[?&]order=/);
  } else {
    await expect(card(page, order)).toHaveAttribute('aria-current', 'true'); // visible in the queue of the shown scope
    await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]order=${order}$`));
  }
}

for (const [name, orderId, otherBranch, otherCount, outOfScope] of [
  ['an order of the other Branch', GARDEN_ORDER, BRANCH_MAIN.id, 5, GARDEN_ORDER],
  ['an order of the Branch being left', MAIN_ORDER, BRANCH_OTHER.id, 1, MAIN_ORDER],
]) {
  test(`1 en: Back / Forward across a Branch change with ${name} keep order and Branch scope consistent`, async ({ page, context }) => {
    ({ stub } = await openHandoff(page, context, {}));
    await openDetail(page, orderId);
    await expectState(page, { branch: ALL, order: orderId, count: 6 });

    await branchSelect(page).selectOption(otherBranch); // the order is outside this scope: it closes
    await expectState(page, { branch: otherBranch, order: null, count: otherCount });
    await expect(card(page, outOfScope)).toHaveCount(0);

    await page.goBack(); // the entry that had the order open: its scope comes back with it
    await expectState(page, { branch: ALL, order: orderId, count: 6 });

    await page.goBack(); // the entry before it: nothing selected, all branches
    await expectState(page, { branch: ALL, order: null, count: 6 });

    await page.goForward();
    await expectState(page, { branch: ALL, order: orderId, count: 6 });
    await page.goForward();
    await expectState(page, { branch: otherBranch, order: null, count: otherCount });
    await shot(page, 'history-branch', 'en', 1365);
  });
}

test('2 en: a delayed detail read that lands after the Branch change or after Back never shows the wrong order', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  stub.hold(`detail:${GARDEN_ORDER}`);
  await card(page, GARDEN_ORDER).click();
  await expect.poll(() => stub.parkedCount(`detail:${GARDEN_ORDER}`)).toBe(1);

  await branchSelect(page).selectOption(BRANCH_MAIN.id); // while the detail is still loading
  await expectState(page, { branch: BRANCH_MAIN.id, order: null, count: 5 });

  stub.release(`detail:${GARDEN_ORDER}`); // the answer of the read the user already left
  await waitUrlSettled();
  await expectState(page, { branch: BRANCH_MAIN.id, order: null, count: 5 });
  await expect(page.getByText('Hana Said')).toHaveCount(0);

  stub.hold(`detail:${GARDEN_ORDER}`);
  await page.goBack(); // back to the entry with the order open: a new read, parked
  await expect(branchSelect(page)).toHaveValue(ALL);
  await expect.poll(() => stub.parkedCount(`detail:${GARDEN_ORDER}`)).toBe(1);
  await page.goForward(); // leave again before it lands
  await expect(branchSelect(page)).toHaveValue(BRANCH_MAIN.id);
  stub.release(`detail:${GARDEN_ORDER}`);
  await waitUrlSettled();
  await expectState(page, { branch: BRANCH_MAIN.id, order: null, count: 5 });
  await expect(page.getByText('Hana Said')).toHaveCount(0);

  stub.hold(`detail:${GARDEN_ORDER}`);
  await page.goBack();
  await expect.poll(() => stub.parkedCount(`detail:${GARDEN_ORDER}`)).toBe(1);
  stub.release(`detail:${GARDEN_ORDER}`); // this time it is still wanted
  await expectState(page, { branch: ALL, order: GARDEN_ORDER, count: 6 });
  expect(stub.mutations()).toEqual([]);
  expect(detailReads().length).toBeGreaterThanOrEqual(3);
});

test('3 en: a deep link to an order, then a Branch change and Back, never leaves an order outside the shown scope', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: `?view=handoff&order=${GARDEN_ORDER}` }));
  await expectState(page, { branch: ALL, order: GARDEN_ORDER, count: 6 });
  await branchSelect(page).selectOption(BRANCH_MAIN.id);
  await expectState(page, { branch: BRANCH_MAIN.id, order: null, count: 5 });
  await page.goBack();
  await expectState(page, { branch: ALL, order: GARDEN_ORDER, count: 6 });
  await expect(queue(page)).toBeVisible();
});

test('4 en: switching to the Branch an open order belongs to keeps it open; Back restores the wider scope with it', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await openDetail(page, MAIN_ORDER);
  await branchSelect(page).selectOption(BRANCH_MAIN.id);
  await expectState(page, { branch: BRANCH_MAIN.id, order: MAIN_ORDER, count: 5 });
  await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${BRANCH_MAIN.id}&order=${MAIN_ORDER}$`));
  await page.goBack();
  await expectState(page, { branch: ALL, order: MAIN_ORDER, count: 6 });
  await page.goForward();
  await expectState(page, { branch: BRANCH_MAIN.id, order: MAIN_ORDER, count: 5 });
});

test('5 en: a deep link names its Branch scope; an unknown, foreign or malformed Branch falls back to all branches without a request for it', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: `?view=handoff&branch=${BRANCH_OTHER.id}` }));
  await expectState(page, { branch: BRANCH_OTHER.id, order: null, count: 1 });
  expect(stub.reads(/\/orders\?branchId=/).every((call) => call.query.includes(BRANCH_OTHER.id))).toBe(true);
  await stub.close();

  for (const bad of ['unknown-branch', '..%2Fx', 'a%2Fb']) {
    ({ stub } = await openHandoff(page, context, { search: `?view=handoff&branch=${bad}` }));
    await expectState(page, { branch: ALL, order: null, count: 6 });
    expect(stub.reads(/branchId=/)).toEqual([]);
    await stub.close();
  }
  // A Branch this member is not authorized for is not in the member's own list, so it is never used.
  ({ stub } = await openHandoff(page, context, { search: `?view=handoff&branch=${BRANCH_OTHER.id}`, branches: [BRANCH_MAIN] }));
  await expect(ready(page)).toHaveText('5'); // Main only (one authorized Branch: no Branch control)
  await expect(branchSelect(page)).toHaveCount(0);
  expect(stub.reads(/branchId=/)).toEqual([]);
});

test('6 en: a hand-edited link whose order lies outside its Branch scope widens the scope instead of leaving them inconsistent', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, { search: `?view=handoff&branch=${BRANCH_MAIN.id}&order=${GARDEN_ORDER}` }));
  await expectState(page, { branch: ALL, order: GARDEN_ORDER, count: 6 });
  await expect(page).not.toHaveURL(/branch=/); // the entry was rewritten, not added
  await expect(card(page, GARDEN_ORDER)).toBeVisible();
});
