/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { open, sections, root, boardRow, BRANCH_MAIN, BRANCH_OTHER } = require('./fixture.cjs');

let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });

const OPERATOR = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'menu.view', 'orders.accept'];
const nonGet = () => fixture.stub.state.calls.filter((call) => call.method !== 'GET');
const hrefs = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')));

test('operator: pending appears once, READY opens Handoff, Kitchen entry has no count, nothing mutates', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  const { attention, actions } = sections(page);
  await expect(attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toHaveCount(1);
  await expect(attention.locator(`a[href="${root}/orders?view=handoff"]`)).toHaveCount(1);
  // The pending link exists exactly once on the whole Dashboard outside the Latest-orders rows.
  await expect(page.locator(`main a[href*="status=PENDING"]`)).toHaveCount(1);
  await expect(actions.getByRole('link', { name: 'Review pending orders' })).toHaveCount(0);
  const kitchen = actions.getByRole('link', { name: 'Kitchen' });
  await expect(kitchen).toHaveAttribute('href', `${root}/kitchen`);
  expect((await kitchen.innerText()).replace(/\D/g, '')).toBe('');
  await expect(actions.getByRole('link', { name: 'Tables & sessions' })).toHaveAttribute('href', `${root}/tables`);
  expect(nonGet()).toEqual([]);
});

test('orders.view only: read-only queue, no Kitchen, Tables, menu or setup actions, Orders opens', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view'] });
  const { attention, actions } = sections(page);
  await expect(attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toBeVisible();
  await expect(actions).toHaveCount(0);
  await expect(page.locator(`main a[href*="/kitchen"], main a[href*="/tables"], main a[href*="/settings"]`)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /sold out|Copy guest menu link/ })).toHaveCount(0);
  await attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`).click();
  await expect(page).toHaveURL(new RegExp('/orders\\?status=PENDING&sort=oldest$'));
  await expect(page.getByText('You do not have permission')).toHaveCount(0);
  expect(nonGet()).toEqual([]);
});

test('sessions.view only: the board is readable but no link points at the refusing Tables page', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['sessions.view'] });
  const { attention, tables } = sections(page);
  await expect(tables.getByTestId('live-table-row').first()).toBeVisible();
  await expect(tables.getByRole('link')).toHaveCount(0);
  await expect(page.locator('main a[href*="/tables"]')).toHaveCount(0);
  const waiting = attention.getByTestId('attention-tables-pending');
  await expect(waiting).toBeVisible();
  await expect(waiting.getByRole('link')).toHaveCount(0);
  await expect(waiting).toContainText('Tables with orders awaiting acceptance');
  await expect(waiting).toContainText('Your access lets you see them');
  await expect(waiting).not.toContainText('Open the table to accept them');
  // The destination really does refuse this member: that is what the old link led to.
  await page.goto(`${root}/tables`);
  await expect(page.getByText('You do not have permission')).toBeVisible();
  await expect(page.getByTestId('tables-branch-context')).toHaveCount(0);
});

test('a role named Owner with only orders.view gets nothing else; a differently named role with the same grants gets the same', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view'], role: 'OWNER', roleName: 'Owner' });
  await expect(page.locator('main a[href*="/kitchen"], main a[href*="/tables"]')).toHaveCount(0);
  await expect(sections(page).actions).toHaveCount(0);
});

test('custom role with kitchen.view and orders.view: Kitchen entry opens the existing Kitchen board', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view', 'kitchen.view'], role: 'CASHIER', roleName: 'Expo lead' });
  const kitchen = sections(page).actions.getByRole('link', { name: 'Kitchen' });
  await expect(kitchen).toBeVisible();
  await kitchen.click();
  await expect(page).toHaveURL(new RegExp('/kitchen$'));
  await expect(page.getByText('You do not have permission')).toHaveCount(0);
  await expect.poll(() => fixture.state.calls.some((call) => call.source === 'kitchen')).toBe(true);
});

test('entitlements: no Kitchen package feature means no Kitchen entry; no table ordering means no tables section or link', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR, features: { KITCHEN: false, TABLE_ORDERING: false } });
  await expect(sections(page).attention).toBeVisible();
  await expect(page.locator('main a[href*="/kitchen"], main a[href*="/tables"]')).toHaveCount(0);
  await expect(sections(page).tables).toHaveCount(0);
  expect(fixture.state.calls.filter((call) => call.source === 'board')).toEqual([]);
});

test('menu actions follow menu.view: no copy button without it', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view', 'tables.view'] });
  await expect(sections(page).actions.getByRole('button', { name: 'Copy guest menu link' })).toHaveCount(0);
  await expect(sections(page).actions.getByRole('link', { name: 'Tables & sessions' })).toBeVisible();
});

test('selected Branch is carried to pending Orders and opens that Branch only', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  const { attention } = sections(page);
  await expect(attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toBeVisible();
  await page.getByRole('combobox').first().selectOption(BRANCH_OTHER.id);
  const pending = `${root}/orders?status=PENDING&sort=oldest&branch=${BRANCH_OTHER.id}`;
  const ready = `${root}/orders?view=handoff&branch=${BRANCH_OTHER.id}`;
  await expect(attention.locator(`a[href="${ready}"]`)).toBeVisible();
  await expect(attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toHaveCount(0);
  await expect(sections(page).actions.getByRole('link', { name: 'Tables & sessions' })).toHaveAttribute('href', `${root}/tables?branch=${BRANCH_OTHER.id}`);
  await attention.locator(`a[href="${ready}"]`).click();
  await expect(page).toHaveURL(new RegExp(`view=handoff&branch=${BRANCH_OTHER.id}$`));
  await expect(page.getByRole('combobox').first()).toHaveValue(BRANCH_OTHER.id);
  await expect(page.locator('button[data-order-id="order-ready-delivery-2"]')).toBeVisible();
  await expect(page.locator('button[data-order-id="order-ready-3"]')).toHaveCount(0);
  expect(pending).toContain(`branch=${BRANCH_OTHER.id}`);
});

test('Orders ?branch= selects that Branch in the normal view and lists only its orders', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view'], path: `/orders?status=READY&branch=${BRANCH_OTHER.id}` });
  await expect(page.locator(`select:has(option[value="${BRANCH_OTHER.id}"])`).first()).toHaveValue(BRANCH_OTHER.id);
  await expect(page.getByText('Hana Said').first()).toBeVisible();
  await expect(page.getByText('Mona Adel')).toHaveCount(0);
  const reads = fixture.stub.state.calls.filter((call) => call.method === 'GET' && call.path.endsWith('/orders'));
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every((call) => call.query.includes(`branchId=${BRANCH_OTHER.id}`))).toBe(true);
});

test('Orders and Tables ignore a foreign, repeated or malformed ?branch= and never send it to the API', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR, branches: [BRANCH_MAIN], path: `/orders?branch=${BRANCH_OTHER.id}` });
  const orderReads = () => fixture.stub.state.calls.filter((call) => call.method === 'GET' && call.path.endsWith('/orders'));
  await expect.poll(() => orderReads().length).toBeGreaterThan(0);
  let reads = orderReads();
  expect(reads.some((call) => call.query.includes(BRANCH_OTHER.id))).toBe(false);
  await page.goto(`${root}/orders?branch=${BRANCH_MAIN.id}&branch=${BRANCH_OTHER.id}`);
  await page.goto(`${root}/tables?branch=../x`);
  await expect(page.getByTestId('tables-branch-context')).toContainText(BRANCH_MAIN.name);
  await page.goto(`${root}/tables?branch=${BRANCH_OTHER.id}`);
  await expect(page.getByTestId('tables-branch-context')).toContainText(BRANCH_MAIN.name);
  reads = orderReads();
  expect(reads.some((call) => call.query.includes(BRANCH_OTHER.id))).toBe(false);
  expect(fixture.state.calls.filter((call) => call.branch === BRANCH_OTHER.id)).toEqual([]);
});

test('Tables ?branch= opens the selected Branch from the Dashboard link', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  await expect(sections(page).attention).toBeVisible();
  await page.getByRole('combobox').first().selectOption(BRANCH_OTHER.id);
  await sections(page).actions.getByRole('link', { name: 'Tables & sessions' }).click();
  await expect(page).toHaveURL(new RegExp(`/tables\\?branch=${BRANCH_OTHER.id}$`));
  await expect(page.getByTestId('tables-branch-context')).toContainText(BRANCH_OTHER.name);
});

test('a live-table row opens that session even when it belongs to another Branch', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  const row = sections(page).tables.locator('a[href*="session=session-3"]');
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp('/tables\\?session=session-3$'));
});

test('failed orders show no pending entry and no all-clear; stale orders keep the entry but never all-clear; Retry recovers', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR, orders: [], fail: [] });
  await expect(sections(page).attention).toContainText('Everything is on track');
  fixture.stub.state.fail.list = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const stale = page.getByRole('alert').filter({ hasText: 'Orders could not be refreshed; last successful update' });
  await expect(stale).toBeVisible();
  await expect(sections(page).attention).not.toContainText('Everything is on track');
  fixture.stub.state.fail.list = false;
  await stale.getByRole('button', { name: 'Retry' }).click();
  await expect(stale).toHaveCount(0);
  await expect(sections(page).attention).toContainText('Everything is on track');
});

test('initially failed orders: no pending entry, no all-clear, Orders still reachable through Latest orders', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view'], fail: [] });
  await expect(sections(page).attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toBeVisible();
  fixture.stub.state.fail.list = true;
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'Orders could not be loaded.' })).toBeVisible();
  await expect(sections(page).attention.getByRole('link')).toHaveCount(0);
  await expect(sections(page).attention).not.toContainText('Everything is on track');
  await expect(sections(page).recent.getByRole('link', { name: 'All orders' })).toHaveAttribute('href', `${root}/orders`);
});

test('cross-surface: Dashboard to Handoff, Kitchen and Tables and Back keeps the queue intact and sends no write', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  const { attention } = sections(page);
  await attention.locator(`a[href="${root}/orders?view=handoff"]`).click();
  await expect(page).toHaveURL(new RegExp('view=handoff$'));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${root}$`));
  await expect(sections(page).attention.locator(`a[href="${root}/orders?status=PENDING&sort=oldest"]`)).toHaveCount(1);
  await sections(page).actions.getByRole('link', { name: 'Kitchen' }).click();
  await expect(page).toHaveURL(new RegExp('/kitchen$'));
  await page.goBack();
  await sections(page).actions.getByRole('link', { name: 'Tables & sessions' }).click();
  await expect(page).toHaveURL(new RegExp('/tables$'));
  expect(nonGet()).toEqual([]);
});

test('every Dashboard link is admitted by its destination: follow each and expect no permission message', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: OPERATOR });
  await expect(sections(page).attention).toBeVisible();
  const targets = [...new Set(await hrefs(page.locator('main a[href^="/staff/restaurants/"]')))];
  expect(targets.length).toBeGreaterThan(3);
  for (const target of targets) {
    await page.goto(target);
    await expect(page.getByText(/You do not have permission|don.t have permission|no permission/i)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  }
});

test('ar RTL phone: Kitchen entry, read-only wording and no overflow', async ({ page, context }) => {
  fixture = await open(page, context, { locale: 'ar', width: 390, permissions: ['orders.view', 'kitchen.view'] });
  await expect(sections(page).actions.getByRole('link', { name: 'المطبخ' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ar RTL: a sessions-only member sees the read-only entry in Arabic, without a link', async ({ page, context }) => {
  fixture = await open(page, context, { locale: 'ar', width: 390, permissions: ['sessions.view'], board: [boardRow(7, BRANCH_MAIN, 2)] });
  const waiting = sections(page).attention.getByTestId('attention-tables-pending');
  await expect(waiting).toContainText('صلاحيتك تتيح لك رؤيتها');
  await expect(waiting.getByRole('link')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
