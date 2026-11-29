/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Tables T2 (Attention-first Grid) browser regressions: the real Staff Tables & QR workspace against the T1
 * stub API. Read with that stub's caveat: this proves what the UI sends and shows, never what the Backend decides.
 */
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER, READ_ONLY_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd, setPending, openSessionAt, EXPECTED_ORDER, AVAILABLE } = require('./fixture.cjs');

const PAGE = `/staff/restaurants/${RESTAURANT_ID}/tables`;
const SHOTS = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
let stub;

test.describe.configure({ mode: 'serial' });
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

/** Starts the stub and loads the page; `wait: false` returns before any card is on screen. */
async function open(page, context, { locale = 'en', permissions, branches, restaurant, crowded = true, clock = false, before, wait = true } = {}) {
  stub = createStub({ ...(permissions ? { permissions } : {}), ...(branches ? { branches } : {}), ...(restaurant ? { restaurant } : {}) });
  if (crowded) crowd(stub);
  if (before) before(stub);
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  if (clock) await page.clock.install();
  await page.goto(PAGE);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  if (wait) await page.locator('[data-testid="tables-grid"] article').first().waitFor();
}

const grid = (page) => page.getByTestId('tables-grid');
const card = (page, number, locale = 'en') =>
  page.getByRole('article', { name: locale === 'ar' ? `طاولة ${number}` : `Table ${number}`, exact: true });
/** Table numbers in DOM (= reading) order. */
const order = (page) => grid(page).locator('article').evaluateAll((els) =>
  els.map((el) => el.getAttribute('aria-label').replace(/^(Table|طاولة) /, '')));
const filters = (page) => page.getByRole('group', { name: 'Filter tables by status' });
const chip = (page, label) => filters(page).getByRole('button').filter({ hasText: new RegExp(`^${label}\\d+$`) });
async function chipCounts(page) {
  const texts = await filters(page).getByRole('button').allInnerTexts();
  return Object.fromEntries(texts.map((text) => {
    const [, label, count] = text.replace(/\s+/g, ' ').trim().match(/^(.*?)\s?(\d+)$/);
    return [label.trim(), Number(count)];
  }));
}
const drawer = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const branchSelect = (page) => page.getByRole('combobox', { name: 'Branch', exact: true });
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const shot = async (page, name, options = {}) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...options });
};
/** The 30 s background board refresh, fired on demand through the installed clock. */
const poll = (page) => page.clock.fastForward(30_000);

test.describe('attention-first crowded grid', () => {
  test('pending tables lead, then open sessions, available, ordering closed and inactive, each in natural number order', async ({ page, context }) => {
    await open(page, context);
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    await expect(page.getByTestId('tables-attention')).toContainText('3 tables have orders awaiting acceptance');
    await expect(page.getByTestId('tables-attention')).toContainText('6 orders in total');
    await expect(page.getByTestId('tables-branch-context')).toHaveText('Main Branch');
    await expect(page.getByTestId('tables-result-count')).toContainText('Showing 25 of 25 tables');

    // A table with orders awaiting acceptance: its own warning band, a review action, the session age.
    const pending = card(page, 7);
    await expect(pending).toHaveAttribute('data-attention', 'pending');
    await expect(pending.getByText('2 awaiting acceptance', { exact: true })).toBeVisible();
    await expect(pending.getByRole('button', { name: 'Review orders' })).toBeVisible();
    await expect(pending.getByRole('button', { name: 'Close session' })).toBeVisible();
    await expect(pending.getByText('Session open', { exact: true })).toBeVisible();
    await expect(pending.getByText(/^\d+ min$/)).toBeVisible();
    await expect(pending.getByText('120.00 EGP')).toBeVisible();

    // Session lifecycle, QR ordering and the table's own availability are separate facts.
    await expect(card(page, 3).getByText('No open session', { exact: true })).toBeVisible();
    await expect(card(page, 3).getByText('Open for ordering', { exact: true })).toBeVisible();
    await expect(card(page, 3).getByRole('button', { name: 'Open session' })).toBeVisible();
    await expect(card(page, 5).getByText('Ordering closed', { exact: true })).toBeVisible();
    await expect(card(page, 5).getByRole('button', { name: 'Open session' })).toBeVisible();
    await expect(card(page, 9).getByText('Table inactive', { exact: true })).toBeVisible();
    await expect(card(page, 9).getByText('Open for ordering', { exact: true })).toHaveCount(0);
    await expect(card(page, 9).getByRole('button', { name: 'Open session' })).toHaveCount(0);
    await expect(card(page, 1).getByRole('button', { name: 'View session' })).toBeVisible();
    await expect(card(page, 1).getByText(/awaiting acceptance/)).toHaveCount(0);
    // Nothing reads as paid, a balance or a ready count.
    await expect(grid(page)).not.toContainText(/paid|balance|ready/i);
    await expect(card(page, 'VIP-Terrace-12')).toBeVisible();
    expect(await noOverflow(page)).toBe(true);
    expect(stub.mutations()).toEqual([]);
  });

  test('filters, counts and search stay accurate and agree with what is shown', async ({ page, context }) => {
    await open(page, context);
    expect(await chipCounts(page)).toEqual({ All: 25, 'Pending orders': 3, 'Open sessions': 5, Available: 17, 'Ordering closed': 2, Inactive: 1 });

    await chip(page, 'Pending orders').click();
    expect(await order(page)).toEqual(['7', '15', '22']);
    await expect(page.getByTestId('tables-attention')).toHaveCount(0);
    await expect(page.getByTestId('tables-result-count')).toContainText('Showing 3 of 25 tables');
    await chip(page, 'Open sessions').click();
    expect(await order(page)).toEqual(['7', '15', '22', '1', '12']);
    await chip(page, 'Inactive').click();
    expect(await order(page)).toEqual(['9']);
    await chip(page, 'All').click();

    const search = page.getByRole('searchbox', { name: 'Search tables' });
    await search.fill('1');
    expect(await chipCounts(page)).toEqual({ All: 13, 'Pending orders': 1, 'Open sessions': 3, Available: 10, 'Ordering closed': 0, Inactive: 0 });
    expect(await order(page)).toEqual(['15', '1', '12', '10', '11', '13', '14', '16', '17', '18', '19', '21', 'VIP-Terrace-12']);
    await search.fill('١٥');
    expect(await order(page)).toEqual(['15']);
    await search.fill('zzz');
    await expect(page.getByText('No tables match')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(search).toHaveValue('');
    expect(await order(page)).toEqual(EXPECTED_ORDER);

    // "Show these tables" shows every pending table, whatever the search was.
    await search.fill('3');
    await page.getByRole('button', { name: 'Show these tables' }).click();
    await expect(search).toHaveValue('');
    expect(await order(page)).toEqual(['7', '15', '22']);
    await expect(chip(page, 'Pending orders')).toHaveAttribute('aria-pressed', 'true');
    expect(stub.mutations()).toEqual([]);
  });
});

test.describe('polling keeps positions safe', () => {
  test('a new pending order moves its table up on the next refresh when nobody is using the grid', async ({ page, context }) => {
    await open(page, context, { clock: true });
    setPending(stub, '12', 1);
    await poll(page);
    await expect.poll(() => order(page)).toEqual(['7', '12', '15', '22', '1', ...AVAILABLE, '5', '20', '9']);
    await expect(page.getByTestId('tables-attention')).toContainText('4 tables have orders awaiting acceptance');
    await expect(page.getByTestId('tables-order-held')).toHaveCount(0);
    expect(await chipCounts(page)).toMatchObject({ 'Pending orders': 4, 'Open sessions': 5 });
  });

  test('with focus in the grid a refresh updates card content but not positions, and the action reaches the intended table', async ({ page, context }) => {
    await open(page, context, { clock: true });
    await card(page, 4).getByRole('button', { name: 'Open session' }).focus();
    setPending(stub, '12', 1);
    await poll(page);
    await expect(card(page, 12).getByText('1 awaiting acceptance', { exact: true })).toBeVisible();
    await expect(card(page, 12).getByRole('button', { name: 'Review orders' })).toBeVisible();
    await expect(page.getByTestId('tables-attention')).toContainText('4 tables have orders awaiting acceptance');
    await expect(page.getByTestId('tables-order-held')).toBeVisible();
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    await page.clock.fastForward(10_000);
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    await page.evaluate(() => window.scrollTo(0, 0)); // focus stays on table 4; the notice is at the top
    await shot(page, 't2-en-1365-held');
    expect(await order(page)).toEqual(EXPECTED_ORDER);

    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Open a session for table 4' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(stub.mutations()).toEqual([]);

    await page.getByRole('button', { name: 'Update positions' }).click();
    await expect(page.getByTestId('tables-order-held')).toHaveCount(0);
    expect(await order(page)).toEqual(['7', '12', '15', '22', '1', ...AVAILABLE, '5', '20', '9']);
  });

  test('pointer activity over the grid holds positions; they update a few seconds after it stops', async ({ page, context }) => {
    await open(page, context, { clock: true });
    // Table 2's Open session button sits right after table 3's in the available group.
    const button = card(page, 2).getByRole('button', { name: 'Open session' });
    await button.scrollIntoViewIfNeeded();
    const target = await button.boundingBox();
    const x = target.x + target.width / 2;
    const y = target.y + target.height / 2;
    openSessionAt(stub, '3');
    // Keep the pointer moving over the grid across the 30 s refresh.
    for (let i = 0; i < 16; i += 1) {
      await page.mouse.move(x + (i % 2) * 6, y);
      await page.clock.fastForward(2_000);
    }
    await expect(card(page, 3).getByText('Session open', { exact: true })).toBeVisible();
    await expect(page.getByTestId('tables-order-held')).toBeVisible();
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    // A tap at the same spot still reaches table 2, not a table that would have moved under the pointer.
    await page.mouse.click(x, y);
    const dialog = page.getByRole('dialog', { name: 'Open a session for table 2' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(stub.mutations()).toEqual([]);

    // Leave the grid (pointer and focus), then the positions catch up.
    await page.getByRole('searchbox', { name: 'Search tables' }).focus();
    await page.mouse.move(5, 5);
    await page.clock.fastForward(3_500);
    await expect(page.getByTestId('tables-order-held')).toHaveCount(0);
    const next = await order(page);
    expect(next.slice(0, 6)).toEqual(['7', '15', '22', '1', '3', '12']);
    expect(stub.mutations()).toEqual([]);
  });
});

test.describe('branch context', () => {
  test('switching branch moves context, counts, attention and filter to the new branch', async ({ page, context }) => {
    await open(page, context);
    await chip(page, 'Pending orders').click();
    await branchSelect(page).selectOption(BRANCH_OTHER.id);
    await expect(page.getByTestId('tables-branch-context')).toHaveText('Garden Branch');
    await expect(page.getByTestId('tables-result-count')).toContainText('Showing 1 of 1 tables');
    await expect(chip(page, 'All')).toHaveAttribute('aria-pressed', 'true');
    expect(await chipCounts(page)).toEqual({ All: 1, 'Pending orders': 0, 'Open sessions': 1, Available: 0, 'Ordering closed': 0 });
    await expect(page.getByTestId('tables-attention')).toHaveCount(0);
    expect(await order(page)).toEqual(['2']);

    await branchSelect(page).selectOption(BRANCH_MAIN.id);
    await expect(page.getByTestId('tables-branch-context')).toHaveText('Main Branch');
    await expect.poll(() => order(page)).toEqual(EXPECTED_ORDER);
    expect(stub.mutations()).toEqual([]);
  });

  test('a member with one branch still sees which branch the grid shows', async ({ page, context }) => {
    await open(page, context, { branches: [BRANCH_MAIN] });
    await expect(branchSelect(page)).toHaveCount(0);
    await expect(page.getByTestId('tables-branch-context')).toHaveText('Main Branch');
  });
});

test.describe('permissions', () => {
  test('read-only: attention order and pending visibility, no mutating action, a view-only note, no request', async ({ page, context }) => {
    await open(page, context, { permissions: READ_ONLY_PERMISSIONS });
    await expect(page.getByText('View only: your account can see tables and sessions but cannot change them.')).toBeVisible();
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    await expect(page.getByRole('button', { name: 'New Table' })).toHaveCount(0);
    await expect(grid(page).getByRole('button', { name: 'Open session' })).toHaveCount(0);
    await expect(grid(page).getByRole('button', { name: 'Close session' })).toHaveCount(0);
    await expect(card(page, 7).getByText('2 awaiting acceptance', { exact: true })).toBeVisible();
    await shot(page, 't2-en-1365-read-only');
    await card(page, 7).getByRole('button', { name: 'Review orders' }).click();
    await expect(drawer(page).getByText('Mint lemonade').first()).toBeVisible();
    await expect(drawer(page).getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await expect(drawer(page).getByRole('button', { name: 'Close session' })).toHaveCount(0);
    expect(stub.mutations()).toEqual([]);
  });

  test('without session access: tables and QR only, natural order, no session data or filters', async ({ page, context }) => {
    await open(page, context, { permissions: ['tables.view'] });
    await expect(page.getByText('Session status is not available to your account. Showing tables and QR codes only.')).toBeVisible();
    const natural = [...Array.from({ length: 24 }, (_, i) => String(i + 1)), 'VIP-Terrace-12'];
    expect(await order(page)).toEqual(natural);
    await expect(filters(page)).toHaveCount(0);
    await expect(page.getByTestId('tables-attention')).toHaveCount(0);
    await expect(grid(page)).not.toContainText(/awaiting acceptance|Session open/);
    await expect(card(page, 9).getByText('Table inactive', { exact: true })).toBeVisible();
    await card(page, 1).getByRole('button', { name: 'More actions for Table 1' }).click();
    await expect(page.getByRole('menuitem', { name: 'View QR' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Edit Table' })).toHaveCount(0);
    expect(stub.mutations()).toEqual([]);
  });
});

test.describe('loading, empty, failed, stale and view-only states', () => {
  test('the grid waits for the first board read instead of showing cards that then jump', async ({ page, context }) => {
    await open(page, context, { wait: false, before: (s) => s.hold(`board:${BRANCH_MAIN.id}`) });
    await expect(page.getByText('Loading table sessions…')).toBeVisible();
    await expect(page.locator('article')).toHaveCount(0);
    stub.release(`board:${BRANCH_MAIN.id}`);
    await expect.poll(() => order(page)).toEqual(EXPECTED_ORDER);
  });

  test('a branch without tables shows the empty state with its create action', async ({ page, context }) => {
    await open(page, context, { crowded: false, wait: false, before: (s) => { s.state.tables.length = 0; s.state.sessions.length = 0; } });
    await expect(page.getByText('No tables yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New Table' })).toHaveCount(2);
    await expect(page.getByTestId('tables-attention')).toHaveCount(0);
  });

  test('a failed table list offers a read-only Retry', async ({ page, context }) => {
    await open(page, context, { wait: false, before: (s) => { s.state.fail.tables = true; } });
    await expect(page.getByText('Could not load tables.')).toBeVisible();
    stub.state.fail.tables = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => order(page)).toEqual(EXPECTED_ORDER);
    expect(stub.mutations()).toEqual([]);
  });

  test('a failed first board read shows tables without session data or actions; Retry restores attention order', async ({ page, context }) => {
    await open(page, context, { before: (s) => { s.state.fail.board = true; } });
    await expect(page.getByText('Could not load table sessions.')).toBeVisible();
    expect(await order(page)).toEqual([...Array.from({ length: 24 }, (_, i) => String(i + 1)), 'VIP-Terrace-12']);
    await expect(grid(page).getByRole('button', { name: /Open session|Close session|Review orders/ })).toHaveCount(0);
    await expect(filters(page)).toHaveCount(0);
    stub.state.fail.board = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => order(page)).toEqual(EXPECTED_ORDER);
  });

  test('a stale board keeps the last attention view for reference without mutating actions', async ({ page, context }) => {
    await open(page, context);
    stub.state.fail.board = true;
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.getByText(/Could not refresh table sessions/)).toBeVisible();
    expect(await order(page)).toEqual(EXPECTED_ORDER);
    await expect(page.getByTestId('tables-attention')).toContainText('3 tables have orders awaiting acceptance');
    await expect(card(page, 7).getByRole('button', { name: 'Review orders' })).toBeVisible();
    await expect(grid(page).getByRole('button', { name: /Open session|Close session/ })).toHaveCount(0);
    expect(stub.mutations()).toEqual([]);
  });

  test('table ordering switched off: table QRs read as a view-only menu, distinct from ordering closed', async ({ page, context }) => {
    await open(page, context, { restaurant: { tableOrderingEnabled: false } });
    await expect(page.getByText(/Table ordering is switched off/)).toBeVisible();
    await expect(card(page, 3).getByText('View-only menu', { exact: true })).toBeVisible();
    await expect(card(page, 3).getByText('Open for ordering', { exact: true })).toHaveCount(0);
    await expect(card(page, 5).getByText('Ordering closed', { exact: true })).toBeVisible();
    await expect(card(page, 7).getByText('Session open', { exact: true })).toBeVisible();
  });
});

// Columns follow the grid's container width (the sidebar appears at 1024 px).
const COLUMNS = { 360: 1, 390: 1, 768: 2, 1024: 2, 1365: 3, 1920: 4 };
for (const locale of ['ar', 'en']) {
  for (const width of Object.keys(COLUMNS).map(Number)) {
    test(`${locale} at ${width}px: crowded grid, direction, columns and no overflow`, async ({ page, context }) => {
      const ar = locale === 'ar';
      await page.setViewportSize({ width, height: 900 });
      await open(page, context, { locale });
      await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      expect(await order(page)).toEqual(EXPECTED_ORDER);
      await expect(page.getByTestId('tables-attention')).toContainText(ar ? '3 طاولات لديها طلبات بانتظار القبول' : '3 tables have orders awaiting acceptance');
      await expect(card(page, 7, locale).getByRole('button', { name: ar ? 'مراجعة الطلبات' : 'Review orders' })).toBeVisible();
      const lefts = await grid(page).locator('article').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      const columns = new Set(lefts).size;
      expect(columns).toBe(COLUMNS[width]);
      if (columns > 1) {
        // The first (most urgent) card sits at the inline start: right in Arabic, left in English.
        const first = lefts[0];
        expect(first).toBe(ar ? Math.max(...lefts) : Math.min(...lefts));
      }
      if (width < 640) {
        // Phones: the status filters are one scrollable row, not three wrapped rows above the grid.
        const tops = await page.getByRole('group', { name: ar ? 'تصفية الطاولات حسب الحالة' : 'Filter tables by status' })
          .getByRole('button').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
        expect(new Set(tops).size).toBe(1);
      }
      expect(await noOverflow(page)).toBe(true);
      await shot(page, `t2-${locale}-${width}-crowded`);
      expect(stub.mutations()).toEqual([]);
    });
  }
}
