/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI evidence only: the T1 in-memory stub is not evidence of Backend authorization or business rules.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, BRANCH_OTHER } = require('../tables-t1/stub-api.cjs');
const { crowd, setPending, EXPECTED_ORDER } = require('../tables-t2/fixture.cjs');

const PAGE = `/staff/restaurants/${RESTAURANT_ID}/tables`;
let stub;
test.describe.configure({ mode: 'serial' });
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

async function open(page, context, { locale = 'en', query = '', clock = false } = {}) {
  stub = createStub();
  crowd(stub);
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  if (clock) await page.clock.install();
  await page.goto(PAGE + query);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.getByTestId('tables-grid').locator('article').first().waitFor();
}
const card = (page, number, locale = 'en') => page.getByRole('article', {
  name: locale === 'ar' ? `طاولة ${number}` : `Table ${number}`, exact: true,
});
const detail = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const grid = (page) => page.getByTestId('tables-grid');
const order = (page) => grid(page).locator('article').evaluateAll((els) =>
  els.map((el) => el.getAttribute('aria-label').replace(/^(Table|طاولة) /, '')));
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function screenshot(page, name) {
  const dir = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name) });
}

for (const locale of ['en', 'ar']) {
  test(`${locale}: desktop split stays usable and closes without changing the URL`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await open(page, context, { locale });
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    const trigger = card(page, 1, locale).getByRole('button', { name: locale === 'ar' ? 'عرض الجلسة' : 'View session' });
    const url = page.url();
    await trigger.click();
    await expect(page.getByTestId('tables-detail-pane')).toBeVisible();
    await expect(detail(page)).toBeVisible();
    await expect(detail(page)).not.toHaveAttribute('aria-modal', 'true');
    await expect(card(page, 1, locale)).toHaveAttribute('aria-current', 'true');
    await expect(grid(page)).toBeVisible();
    await screenshot(page, `t3-${locale}-1920-split.png`);
    expect(page.url()).toBe(url);
    expect(await noOverflow(page)).toBe(true);
    const gridBox = await grid(page).boundingBox();
    const paneBox = await page.getByTestId('tables-detail-pane').boundingBox();
    if (locale === 'en') expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(paneBox.x + 1);
    else expect(paneBox.x + paneBox.width).toBeLessThanOrEqual(gridBox.x + 1);
    if (locale === 'en') await page.keyboard.press('Escape');
    else await detail(page).getByRole('button', { name: 'إغلاق اللوحة' }).click();
    await expect(detail(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(stub.mutations()).toEqual([]);
  });
}

test('Arabic phone uses an RTL modal without horizontal overflow', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page, context, { locale: 'ar' });
  await card(page, 1, 'ar').getByRole('button', { name: 'عرض الجلسة' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(detail(page)).toHaveAttribute('aria-modal', 'true');
  await expect(detail(page)).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  // The modal must cover the fixed mobile navigation as well as trap keyboard focus.
  expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight - 20)?.closest('[aria-labelledby="session-drawer-title"]'))).toBe(true);
  await screenshot(page, 't3-ar-360-modal.png');
  expect(stub.mutations()).toEqual([]);
});

test('mobile modal traps focus; nested confirmation Escape returns to the session, then closes it', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, context);
  const trigger = card(page, 1).getByRole('button', { name: 'View session' });
  await trigger.click();
  await expect(detail(page)).toHaveAttribute('role', 'dialog');
  await expect(detail(page)).toHaveAttribute('aria-modal', 'true');
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await detail(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await detail(page).getByRole('button', { name: 'Close session' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Close this session?' });
  await expect(confirmation).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Close session' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(detail(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(stub.mutations()).toEqual([]);
});

test('printable summary remains available and its nested modal returns focus', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { window.print = () => { window.__printed = true; }; });
  const timestamp = '2026-11-29T10:00:00.000Z';
  await page.route('**/table-sessions/session-main/bill', (route) => route.fulfill({
    status: 200,
    headers: { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' },
    json: { data: { generatedAt: timestamp, restaurant: { name: 'Fixture', currencyCode: 'EGP', logoAssetPath: null },
      branch: { name: 'Main Branch' }, table: { tableNumber: '1' },
      session: { id: 'session-main', status: 'OPEN', openedAt: timestamp, closedAt: null },
      rounds: [], awaitingRounds: [], totals: { acceptedTotal: '120.00', pendingTotal: '0.00' } } },
  }));
  await open(page, context);
  await card(page, 1).getByRole('button', { name: 'View session' }).click();
  const summaryButton = detail(page).getByRole('button', { name: 'Print order summary' });
  await summaryButton.click();
  const summary = page.getByRole('dialog', { name: 'Table Order Summary' });
  await expect(summary).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Print summary' })).toBeEnabled();
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press('Tab');
    expect(await summary.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await summary.getByRole('button', { name: 'Print summary' }).click();
  await expect.poll(() => page.evaluate(() => window.__printed)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(summary).toHaveCount(0);
  await expect(detail(page)).toBeVisible();
  await expect(summaryButton).toBeFocused();
});

test('resizing across the workspace threshold keeps the selected session and switches modality', async ({ page, context }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await open(page, context);
  await card(page, 1).getByRole('button', { name: 'View session' }).click();
  await expect(page.getByTestId('tables-detail-pane')).toBeVisible();
  await expect(detail(page).getByRole('heading', { name: 'Table 1' })).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(detail(page)).toHaveAttribute('aria-modal', 'true');
  await expect(detail(page).getByRole('heading', { name: 'Table 1' })).toBeVisible();
  expect(await noOverflow(page)).toBe(true);
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect(page.getByTestId('tables-detail-pane')).toBeVisible();
  await expect(detail(page)).not.toHaveAttribute('aria-modal', 'true');
  await expect(detail(page).getByRole('heading', { name: 'Table 1' })).toBeVisible();
  expect(stub.mutations()).toEqual([]);
});

test('split keeps search, filters and selected identity', async ({ page, context }) => {
  await page.setViewportSize({ width: 1920, height: 800 });
  await open(page, context);
  const search = page.getByRole('searchbox', { name: 'Search tables' });
  await search.fill('1');
  const pending = page.getByRole('group', { name: 'Filter tables by status' }).getByRole('button', { name: /Pending orders/ });
  await pending.click();
  await card(page, 15).getByRole('button', { name: 'Review orders' }).click();
  await expect(card(page, 15)).toHaveAttribute('aria-current', 'true');
  await expect(detail(page).getByRole('heading', { name: 'Table 15' })).toBeVisible();
  await expect(search).toHaveValue('1');
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  await detail(page).getByRole('button', { name: 'Close panel' }).click();
  await expect(search).toHaveValue('1');
  await expect(pending).toHaveAttribute('aria-pressed', 'true');
  expect(stub.mutations()).toEqual([]);
});

test('split grid and session detail scroll independently', async ({ page, context }) => {
  await page.setViewportSize({ width: 1920, height: 500 });
  await open(page, context);
  await card(page, 1).getByRole('button', { name: 'View session' }).click();
  const gridScroll = grid(page).locator('xpath=..');
  const detailScroll = detail(page).locator('.overflow-y-auto');
  expect(await gridScroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await detailScroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await gridScroll.evaluate((el) => { el.scrollTop = 150; });
  expect(await gridScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await detailScroll.evaluate((el) => el.scrollTop)).toBe(0);
  await detailScroll.evaluate((el) => { el.scrollTop = 100; });
  expect(await detailScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await gridScroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(stub.mutations()).toEqual([]);
});

test('cross-branch deep link and history preserve branch context in split view', async ({ page, context }) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await open(page, context, { query: '?session=session-garden' });
  await expect(detail(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Branch', exact: true })).toHaveValue(BRANCH_OTHER.id);
  await detail(page).getByRole('button', { name: 'Close panel' }).click();
  await page.locator('button[aria-pressed]', { hasText: 'Session history' }).click();
  await page.locator('#past-branch').selectOption('all');
  await page.locator('li').filter({ hasText: 'Garden Branch' }).getByRole('button', { name: 'View session' }).click();
  await expect(detail(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
  await expect(detail(page).getByRole('button', { name: 'Close session' })).toBeEnabled();
  expect(stub.mutations()).toEqual([]);
});

for (const gesture of ['pointer', 'keyboard']) {
  test(`polling during a held ${gesture} gesture does not activate another table`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1365, height: 900 });
    await open(page, context, { clock: true });
    const trigger = card(page, 4).getByRole('button', { name: 'Open session' });
    await trigger.scrollIntoViewIfNeeded();
    if (gesture === 'pointer') {
      const box = await trigger.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
    } else {
      await trigger.focus();
      await page.keyboard.down('Space');
    }
    setPending(stub, '12', 1);
    await page.clock.fastForward(30_000);
    await expect(card(page, 12).getByText('1 awaiting acceptance', { exact: true })).toBeVisible();
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    expect(stub.mutations()).toEqual([]);
    if (gesture === 'pointer') await page.mouse.up();
    else await page.keyboard.up('Space');
    // A read intersected the gesture: even the original target must not activate.
    await expect(page.getByRole('dialog', { name: /Open a session for table/ })).toHaveCount(0);
    await expect(page.getByText('The table board refreshed during your action. Please check the latest state and try again.')).toBeVisible();
    expect(stub.mutations()).toEqual([]);
  });
}
