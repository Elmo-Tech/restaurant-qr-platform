/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs these files as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { createStub, ticket, RESTAURANT_ID } = require('../kitchen-k2/stub-api.cjs');
const { boardTickets } = require('../kitchen-k2/scenario.cjs');
const { crowded } = require('./fixtures.cjs');

const BOARD = `/staff/restaurants/${RESTAURANT_ID}/kitchen`;
const section = (page, name) => page.locator('section').filter({ has: page.locator(`h2`).filter({ hasText: name }) }).first();
const card = (col, name) => col.locator('article').filter({ has: col.page().getByRole('heading', { name, exact: true }) });
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const item = (name) => [{ name, variantName: null, quantity: 1, modifiers: [] }];
let stub;
test.describe.configure({ mode: 'serial' });
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });
async function open(page, context, { locale = 'en', tickets = boardTickets(locale), permissions } = {}) {
  stub = createStub({ tickets, ...(permissions ? { permissions } : {}) });
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(BOARD);
  await page.locator('article').first().waitFor();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
}

for (const width of [768, 834, 1023, 1024, 1180, 1280, 1440, 1920]) {
  test(`${width}px switches between focus and the complete three-stage board`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: width === 768 ? 1024 : width === 834 ? 1194 : width === 1180 ? 820 : 900 });
    await open(page, context);
    expect(await noOverflow(page)).toBe(true);
    if (width < 1024) {
      await expect(page.getByRole('tab')).toHaveCount(3);
      await expect(page.locator('article')).toHaveCount(1);
    } else {
      await expect(page.getByRole('tab')).toHaveCount(0);
      await expect(page.locator('article')).toHaveCount(7);
      const cols = ['New', 'Preparing', 'Ready'].map((name) => section(page, name));
      for (const col of cols) await expect(col).toBeVisible();
      const boxes = await Promise.all(cols.map((col) => col.boundingBox()));
      expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
      expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x);
    }
  });
}

test('resizing across the breakpoint preserves the mobile focused ticket', async ({ page, context }) => {
  await page.setViewportSize({ width: 834, height: 1194 });
  await open(page, context);
  await page.getByRole('button', { name: /Show Table 3/ }).click();
  await expect(page.locator('article').getByRole('heading', { name: 'Table 3', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.locator('article')).toHaveCount(7);
  await page.setViewportSize({ width: 834, height: 1194 });
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.locator('article').getByRole('heading', { name: 'Table 3', exact: true })).toBeVisible();
  expect(stub.state.patchCalls).toEqual([]);
});

for (const locale of ['en', 'ar']) {
  test(`${locale}: crowded stages scroll independently, retain headings and expose long ticket content`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, context, { locale, tickets: crowded(locale) });
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    const names = locale === 'ar' ? ['جديد', 'قيد التحضير', 'جاهز'] : ['New', 'Preparing', 'Ready'];
    const cols = names.map((name) => page.locator('section').filter({ has: page.locator('h2').filter({ hasText: name }) }).first());
    for (const col of cols) {
      await expect(col).toBeVisible();
      await expect(col.locator('article')).toHaveCount(9);
      await expect(col.locator('h2')).toContainText('9');
    }
    const boxes = await Promise.all(cols.map((col) => col.boundingBox()));
    expect(locale === 'ar' ? boxes[0].x > boxes[2].x : boxes[0].x < boxes[2].x).toBe(true);
    expect(await noOverflow(page)).toBe(true);
    const scrollers = [];
    for (const col of cols) {
      const locator = col.locator('*');
      const index = await locator.evaluateAll((nodes) => nodes.findIndex((node) => node.querySelector('article') && node.scrollHeight > node.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(node).overflowY)));
      expect(index, 'stage needs an independently scrollable ticket list').toBeGreaterThanOrEqual(0);
      scrollers.push(locator.nth(index));
    }
    await scrollers[0].focus();
    await expect(scrollers[0]).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => scrollers[0].evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await scrollers[0].evaluate((node) => { node.scrollTop = node.scrollHeight; });
    expect(await scrollers[0].evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    expect(await scrollers[1].evaluate((node) => node.scrollTop)).toBe(0);
    await expect(cols[0].locator('h2')).toBeInViewport();
    await expect(cols[0].locator('article').last()).toBeInViewport();
    const scrollBefore = await scrollers[0].evaluate((node) => node.scrollTop);
    stub.state.tickets.push(ticket({ id: 'poll-arrival', status: 'PREPARING', table: { id: 'poll-table', tableNumber: '99' }, stageMinutes: 60, items: item('Poll arrival') }));
    await expect(cols[1].locator('article')).toHaveCount(10, { timeout: 15_000 });
    expect(await scrollers[0].evaluate((node) => node.scrollTop)).toBe(scrollBefore);
    await scrollers[0].evaluate((node) => { node.scrollTop = 0; });
    await expect(cols[0].locator('article').first().getByText(locale === 'ar' ? /حساسية بدون سمسم/ : /Allergy: no sesame/)).toBeAttached();
    expect(await cols[0].locator('article').first().locator('li').count()).toBeGreaterThanOrEqual(6);
  });
}

test('a real poll between pointer-down and pointer-up cannot activate a displaced ticket', async ({ page, context }) => {
  await open(page, context);
  const newCol = section(page, 'New');
  const action = card(newCol, 'Table 7').getByRole('button', { name: 'Start preparing' });
  await action.scrollIntoViewIfNeeded();
  const box = await action.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  stub.state.tickets.push(ticket({ id: 'arrival', status: 'ACCEPTED', table: { id: 'arrival-table', tableNumber: '99' }, stageMinutes: 90, items: item('New arrival') }));
  await expect(newCol.locator('article')).toHaveCount(5, { timeout: 15_000 });
  await page.mouse.up();
  await expect(page.getByText('The board refreshed while you were pressing. Check the ticket and try again.')).toBeVisible();
  // Allow a wrongly dispatched fetch to reach the stub before asserting its absence.
  await page.waitForTimeout(500);
  // A no-op is required even if the old target still occupies the pointer coordinates.
  expect(stub.state.patchCalls).toEqual([]);
});

test('a poll during a stationary press refuses the old activation and explains why', async ({ page, context }) => {
  await open(page, context);
  const target = card(section(page, 'New'), 'Table 7').getByRole('button', { name: 'Start preparing' });
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  stub.state.tickets.push(ticket({ id: 'other-stage', status: 'PREPARING', table: { id: 'other-table', tableNumber: '98' }, stageMinutes: 1, items: item('Arrival') }));
  await expect(section(page, 'Preparing').locator('article')).toHaveCount(3, { timeout: 15_000 });
  await page.mouse.up();
  await expect(page.getByText('The board refreshed while you were pressing. Check the ticket and try again.')).toBeVisible();
  expect(stub.state.patchCalls).toEqual([]);
  await target.click();
  await expect.poll(() => stub.state.patchCalls.length).toBe(1);
  expect(stub.state.patchCalls[0]).toMatchObject({ id: 'b-late', expectedStatus: 'ACCEPTED', status: 'PREPARING' });
});

test('Space held across a poll cannot activate a stale ticket', async ({ page, context }) => {
  await open(page, context);
  const target = card(section(page, 'New'), 'Table 7').getByRole('button', { name: 'Start preparing' });
  await target.focus();
  await page.keyboard.down('Space');
  stub.state.tickets.push(ticket({ id: 'other-stage', status: 'PREPARING', table: { id: 'other-table', tableNumber: '98' }, stageMinutes: 1, items: item('Arrival') }));
  await expect(section(page, 'Preparing').locator('article')).toHaveCount(3, { timeout: 15_000 });
  await page.keyboard.up('Space');
  await expect(page.getByText('The board refreshed while you were pressing. Check the ticket and try again.')).toBeVisible();
  expect(stub.state.patchCalls).toEqual([]);
});

test('keyboard focus remains tied to the same ticket after a poll reorders the column', async ({ page, context }) => {
  await open(page, context);
  const newCol = section(page, 'New');
  const target = card(newCol, 'Table 3').getByRole('button', { name: 'Start preparing' });
  await target.focus();
  stub.state.tickets.push(ticket({ id: 'arrival', status: 'ACCEPTED', table: { id: 'arrival-table', tableNumber: '99' }, stageMinutes: 90, items: item('New arrival') }));
  await expect(newCol.locator('article')).toHaveCount(5, { timeout: 15_000 });
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => stub.state.patchCalls.length).toBe(1);
  expect(stub.state.patchCalls[0]).toMatchObject({ id: 'd-tie-2', expectedStatus: 'ACCEPTED', status: 'PREPARING' });
});

test('desktop actions are guarded and read-only controls cannot mutate', async ({ page, context }) => {
  await open(page, context, { permissions: ['kitchen.view', 'orders.view'] });
  const actions = page.getByRole('button', { name: /Start preparing|Mark ready/ });
  expect(await actions.count()).toBeGreaterThan(0);
  for (const button of await actions.all()) await expect(button).toBeDisabled();
  expect(stub.state.patchCalls).toEqual([]);
});

test('desktop double click advances only the intended ticket with expected status', async ({ page, context }) => {
  await open(page, context);
  const target = card(section(page, 'New'), 'Sara');
  await target.getByRole('button', { name: 'Start preparing' }).dblclick();
  await expect(card(section(page, 'Preparing'), 'Sara')).toBeVisible();
  expect(stub.state.patchCalls).toHaveLength(1);
  expect(stub.state.patchCalls[0]).toMatchObject({ id: 'a-newest-stage', expectedStatus: 'ACCEPTED', status: 'PREPARING' });
});
