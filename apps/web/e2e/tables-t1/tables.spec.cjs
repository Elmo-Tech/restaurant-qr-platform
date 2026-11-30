/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Tables T1 (recovery and branch safety) browser regressions: the real Staff Tables & QR workspace against the
 * stub API in ./stub-api.cjs. Read with that file's caveat: this proves what the UI sends and shows, never what
 * the Backend decides.
 */
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER, READ_ONLY_PERMISSIONS } = require('./stub-api.cjs');

const PAGE = `/staff/restaurants/${RESTAURANT_ID}/tables`;
const STALE_BOARD = /Could not refresh table sessions/;
const UNKNOWN = 'The result could not be confirmed. Check the latest session before taking another action.';
const STALE_DETAIL = 'This session may be out of date. Refresh it before taking action.';
let stub;

test.describe.configure({ mode: 'serial' });
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

async function open(page, context, { locale = 'en', query = '', permissions, extraMainTables, clock = false, before } = {}) {
  stub = createStub({ ...(permissions ? { permissions } : {}), ...(extraMainTables ? { extraMainTables } : {}) });
  if (before) before(stub);
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  // A real clock that still runs, so the workspace's 30 s background board refresh can be fired on demand.
  if (clock) await page.clock.install();
  await page.goto(PAGE + query);
  await page.locator('article').first().waitFor();
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
}

const card = (page, number, locale = 'en') =>
  page.getByRole('article', { name: locale === 'ar' ? `طاولة ${number}` : `Table ${number}`, exact: true });
const drawer = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const closeDialog = (page) => page.getByRole('dialog', { name: 'Close this session?' });
const openDialog = (page, number) => page.getByRole('dialog', { name: `Open a session for table ${number}` });
const branchSelect = (page) => page.getByRole('combobox', { name: 'Branch', exact: true });
const writes = (pattern) => stub.mutations().filter((call) => pattern.test(call.path));
/** Two clicks in the same task: React cannot re-render (and disable) in between, so only a synchronous lock stops the second. */
const tapTwice = (locator) => locator.evaluate((element) => { element.click(); element.click(); });
/** Submits the form directly, bypassing a disabled submit button, to reach the handler's own guard. */
const forceSubmit = (dialog) => dialog.locator('form').evaluate((form) => form.requestSubmit());
/** A branch change that arrives while a modal blocks pointer input (the modal is not what protects the branch). */
const changeBranchUnderModal = (page, branchId) => branchSelect(page).evaluate((select, id) => {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, id);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}, branchId);
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe('stale data disables mutations, a read restores them', () => {
  test('a failed board reread disables an already-open Open session dialog until a later read succeeds', async ({ page, context }) => {
    await open(page, context, { clock: true });
    await card(page, 3).getByRole('button', { name: 'Open session' }).click();
    const dialog = openDialog(page, 3);
    await expect(dialog.getByRole('button', { name: 'Open session' })).toBeEnabled();

    stub.state.fail.board = true;
    await page.clock.fastForward(30_000);
    await expect(dialog.getByRole('button', { name: 'Open session' })).toBeDisabled();
    await expect(dialog.getByText('Refresh the table sessions before opening a session.')).toBeVisible();
    await forceSubmit(dialog);
    expect(stub.mutations()).toEqual([]);

    stub.state.fail.board = false;
    await page.clock.fastForward(30_000);
    await expect(dialog.getByRole('button', { name: 'Open session' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Open session' }).click();
    await expect(drawer(page)).toBeVisible();
    expect(writes(/\/table-sessions$/)).toHaveLength(1);
    expect(writes(/\/table-sessions$/)[0].body).toEqual({ tableId: 'table-main-3' });
  });

  test('a failed board reread disables an already-open Close dialog; the read-only Retry restores the action', async ({ page, context }) => {
    await open(page, context, { clock: true });
    await card(page, 1).getByRole('button', { name: 'Close session' }).click();
    const dialog = closeDialog(page);
    await expect(dialog.getByRole('button', { name: 'Close session' })).toBeEnabled();

    stub.state.fail.board = true;
    await page.clock.fastForward(30_000);
    await expect(dialog.getByRole('button', { name: 'Close session' })).toBeDisabled();
    await expect(dialog.getByText(STALE_DETAIL)).toBeVisible();
    await forceSubmit(dialog);
    expect(stub.mutations()).toEqual([]);

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(drawer(page).getByRole('button', { name: 'Close session' })).toBeDisabled();
    await drawer(page).getByRole('button', { name: 'Close panel' }).click();
    await expect(page.getByText(STALE_BOARD)).toBeVisible();
    // The last loaded board stays visible for reference, without its mutating actions.
    await expect(card(page, 1).getByRole('button', { name: 'View session' })).toBeVisible();
    await expect(card(page, 1).getByRole('button', { name: 'Close session' })).toHaveCount(0);
    await expect(card(page, 3).getByRole('button', { name: 'Open session' })).toHaveCount(0);

    stub.state.fail.board = false;
    const boardReads = stub.reads(/\/board/).length;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByText(STALE_BOARD)).toHaveCount(0);
    expect(stub.reads(/\/board/).length).toBe(boardReads + 1);
    await card(page, 1).getByRole('button', { name: 'Close session' }).click();
    await expect(closeDialog(page).getByRole('button', { name: 'Close session' })).toBeEnabled();
    expect(stub.mutations()).toEqual([]);
  });

  test('a failed detail reread after an unknown order outcome disables every session action until Retry', async ({ page, context }) => {
    await open(page, context);
    await card(page, 1).getByRole('button', { name: 'View session' }).click();
    const panel = drawer(page);
    await expect(panel.getByRole('button', { name: 'Start preparing' })).toBeEnabled();

    stub.state.mutation = { status: 503, commit: false };
    stub.state.fail.detail = true;
    await panel.getByRole('button', { name: 'Start preparing' }).click();
    await expect(panel.getByText(UNKNOWN)).toBeVisible();
    await expect(panel.getByText(STALE_DETAIL)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Start preparing' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Close session' })).toBeDisabled();
    // The stale details stay on screen for reference.
    await expect(panel.getByText('Koshari')).toBeVisible();

    stub.state.fail.detail = false;
    const detailReads = stub.reads(/\/table-sessions\/session-main$/).length;
    await panel.getByRole('button', { name: 'Retry' }).click();
    await expect(panel.getByText(STALE_DETAIL)).toHaveCount(0);
    // Orders P4.1 recovery: the successful read still shows the old status, which is NOT proof the write failed
    // (the server may still commit it), so the uncertain order stays paused; the rest of the session is usable.
    await expect(panel.getByText(/Still Accepted at .*the earlier request may still be applied/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Start preparing' })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Close session' })).toBeEnabled();
    expect(stub.reads(/\/table-sessions\/session-main$/).length).toBe(detailReads + 1);
    expect(writes(/\/status$/)).toHaveLength(1);
  });
});

test.describe('conflicts and unknown outcomes are reconciled by reads, never replayed', () => {
  for (const { label, mutation, closed } of [
    { label: '409 conflict', mutation: { status: 409, commit: false }, closed: false },
    { label: '503 that did commit', mutation: { status: 503, commit: true }, closed: true },
    { label: 'dropped connection', mutation: { status: 'drop', commit: false }, closed: false },
  ]) {
    test(`closing a session: ${label}`, async ({ page, context }) => {
      await open(page, context);
      await card(page, 1).getByRole('button', { name: 'Close session' }).click();
      stub.state.mutation = mutation;
      const before = stub.reads(/\/table-sessions\/session-main$/).length;
      await closeDialog(page).getByRole('button', { name: 'Close session' }).click();
      await expect(closeDialog(page)).toHaveCount(0);
      await expect.poll(() => stub.reads(/\/table-sessions\/session-main$/).length).toBeGreaterThan(before);
      if (mutation.status !== 409) await expect(drawer(page).getByText(UNKNOWN)).toBeVisible();
      // The authoritative reread decides what the panel offers next.
      if (closed) await expect(drawer(page).getByRole('button', { name: 'Close session' })).toHaveCount(0);
      else await expect(drawer(page).getByRole('button', { name: 'Close session' })).toBeEnabled();
      await page.waitForTimeout(1_500);
      expect(writes(/\/close$/)).toHaveLength(1);
      await drawer(page).getByRole('button', { name: 'Close panel' }).click();
      if (closed) await expect(card(page, 1).getByRole('button', { name: 'Open session' })).toBeVisible();
      else await expect(card(page, 1).getByRole('button', { name: 'Close session' })).toBeVisible();
    });
  }

  test('an order already moved elsewhere: one guarded PATCH, then the current state', async ({ page, context }) => {
    await open(page, context);
    await card(page, 1).getByRole('button', { name: 'View session' }).click();
    await expect(drawer(page).getByRole('button', { name: 'Start preparing' })).toBeEnabled();
    stub.state.sessions[0].rounds[0].order.status = 'PREPARING';
    await drawer(page).getByRole('button', { name: 'Start preparing' }).click();
    await expect(drawer(page).getByText('This order was already updated. Showing the latest state.')).toBeVisible();
    await expect(drawer(page).getByRole('button', { name: 'Mark ready' })).toBeEnabled();
    await page.waitForTimeout(1_000);
    expect(writes(/\/status$/).map((call) => call.body)).toEqual([{ expectedStatus: 'ACCEPTED', status: 'PREPARING' }]);
  });

  test('opening a session with an unknown outcome is never presented as failed and never repeated', async ({ page, context }) => {
    await open(page, context);
    stub.state.mutation = { status: 503, commit: true };
    await card(page, 3).getByRole('button', { name: 'Open session' }).click();
    await openDialog(page, 3).getByRole('button', { name: 'Open session' }).click();
    await expect(page.getByText('The session opening result could not be confirmed.', { exact: false })).toBeVisible();
    await expect(card(page, 3).getByRole('button', { name: 'View session' })).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(writes(/\/table-sessions$/)).toHaveLength(1);
  });
});

test.describe('double taps send one mutation', () => {
  test('close, order transition and open each send exactly one request', async ({ page, context }) => {
    await open(page, context);
    stub.hold('mutation');
    await card(page, 1).getByRole('button', { name: 'View session' }).click();
    await tapTwice(drawer(page).getByRole('button', { name: 'Start preparing' }));
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    stub.release('mutation');
    await expect(drawer(page).getByRole('button', { name: 'Mark ready' })).toBeEnabled();
    expect(writes(/\/status$/)).toHaveLength(1);

    stub.hold('mutation');
    await drawer(page).getByRole('button', { name: 'Close session' }).click();
    await tapTwice(closeDialog(page).getByRole('button', { name: 'Close session' }));
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    stub.release('mutation');
    await expect(drawer(page).getByText(/Session closed\./)).toBeVisible();
    expect(writes(/\/close$/)).toHaveLength(1);
    await drawer(page).getByRole('button', { name: 'Close panel' }).click();

    await expect(card(page, 3).getByRole('button', { name: 'Open session' })).toBeVisible();
    stub.hold('mutation');
    await card(page, 3).getByRole('button', { name: 'Open session' }).click();
    await tapTwice(openDialog(page, 3).getByRole('button', { name: 'Open session' }));
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    stub.release('mutation');
    await expect(drawer(page)).toBeVisible();
    expect(writes(/\/table-sessions$/)).toHaveLength(1);
  });
});

test.describe('late responses stay in their own branch and session', () => {
  test('a late board response for the previous branch cannot repaint the new one', async ({ page, context }) => {
    await open(page, context);
    stub.hold(`board:${BRANCH_MAIN.id}`);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => stub.parkedCount(`board:${BRANCH_MAIN.id}`)).toBe(1);
    await branchSelect(page).selectOption(BRANCH_OTHER.id);
    await expect(card(page, 2).getByRole('button', { name: 'Close session' })).toBeVisible();
    stub.release(`board:${BRANCH_MAIN.id}`);
    await page.waitForTimeout(1_000);
    await expect(card(page, 1)).toHaveCount(0);
    await expect(page.getByText('Table sessions are up to date.')).toBeVisible();
    await expect(card(page, 2).getByRole('button', { name: 'Close session' })).toBeVisible();
  });

  test('a late session detail cannot replace the session now open, nor switch its branch', async ({ page, context }) => {
    await open(page, context);
    stub.hold('detail:session-main');
    await card(page, 1).getByRole('button', { name: 'View session' }).click();
    await expect.poll(() => stub.parkedCount('detail:session-main')).toBe(1);
    await drawer(page).getByRole('button', { name: 'Close panel' }).click();
    await branchSelect(page).selectOption(BRANCH_OTHER.id);
    await card(page, 2).getByRole('button', { name: 'View session' }).click();
    await expect(drawer(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
    stub.release('detail:session-main');
    await page.waitForTimeout(1_000);
    await expect(drawer(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
    await expect(branchSelect(page)).toHaveValue(BRANCH_OTHER.id);
    await expect(drawer(page).getByRole('button', { name: 'Close session' })).toBeEnabled();
  });

  test('a late order write keeps the branch locked until it settles, then changes nothing elsewhere', async ({ page, context }) => {
    await open(page, context);
    stub.hold('mutation');
    await card(page, 1).getByRole('button', { name: 'View session' }).click();
    await drawer(page).getByRole('button', { name: 'Start preparing' }).click();
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    await drawer(page).getByRole('button', { name: 'Close panel' }).click();
    await expect(branchSelect(page)).toBeDisabled();
    stub.release('mutation');
    await expect(branchSelect(page)).toBeEnabled();
    await expect(drawer(page)).toHaveCount(0);
    await branchSelect(page).selectOption(BRANCH_OTHER.id);
    await expect(card(page, 2).getByRole('button', { name: 'Close session' })).toBeVisible();
    expect(stub.mutations().map((call) => call.path)).toEqual([`/api/v1/restaurants/${RESTAURANT_ID}/orders/order-main/status`]);
  });
});

test.describe('cross-branch deep links and history stay usable', () => {
  test('a deep link to another branch selects that branch and its session can be closed', async ({ page, context }) => {
    await open(page, context, { query: '?session=session-garden' });
    await expect(drawer(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
    await expect(branchSelect(page)).toHaveValue(BRANCH_OTHER.id);
    await expect(drawer(page).getByText('Select this session’s branch to take action.')).toHaveCount(0);
    await drawer(page).getByRole('button', { name: 'Close session' }).click();
    await closeDialog(page).getByRole('button', { name: 'Close session' }).click();
    await expect(drawer(page).getByText(/Session closed\./)).toBeVisible();
    expect(stub.mutations().map((call) => call.path)).toEqual([`/api/v1/restaurants/${RESTAURANT_ID}/table-sessions/session-garden/close`]);
  });

  test('a session opened from all-branch history moves the board to its branch and stays actionable', async ({ page, context }) => {
    await open(page, context);
    await page.locator('button[aria-pressed]', { hasText: 'Session history' }).click();
    await page.locator('#past-branch').selectOption('all');
    const row = page.locator('li').filter({ hasText: 'Garden Branch' });
    await row.getByRole('button', { name: 'View session' }).click();
    await expect(drawer(page).getByRole('heading', { name: 'Table 2' })).toBeVisible();
    await expect(drawer(page).getByRole('button', { name: 'Close session' })).toBeEnabled();
    await drawer(page).getByRole('button', { name: 'Close session' }).click();
    await closeDialog(page).getByRole('button', { name: 'Close session' }).click();
    await expect(drawer(page).getByText(/Session closed\./)).toBeVisible();
    expect(stub.mutations().map((call) => call.path)).toEqual([`/api/v1/restaurants/${RESTAURANT_ID}/table-sessions/session-garden/close`]);
    await drawer(page).getByRole('button', { name: 'Close panel' }).click();
    await page.locator('button[aria-pressed]', { hasText: 'Tables' }).first().click();
    await expect(branchSelect(page)).toHaveValue(BRANCH_OTHER.id);
  });

  test('changing the history branch clears a table-specific filter', async ({ page, context }) => {
    await open(page, context);
    await card(page, 1).getByRole('button', { name: 'More actions for Table 1' }).click();
    await page.getByRole('menuitem', { name: 'Session history' }).click();
    await expect(page.getByText('Showing table 1 only')).toBeVisible();
    await page.locator('#past-branch').selectOption(BRANCH_OTHER.id);
    await expect(page.getByText('Showing table 1 only')).toHaveCount(0);
    await expect(page.locator('li').filter({ hasText: 'Table 2' })).toBeVisible();
  });
});

test.describe('branch switching clears branch-scoped UI state', () => {
  test('queued and in-flight QR lookups of the previous branch never run against, or land in, the new one', async ({ page, context }) => {
    await open(page, context, { extraMainTables: 6, before: (s) => s.hold(`qr:${BRANCH_MAIN.id}`) });
    await expect.poll(() => stub.parkedCount(`qr:${BRANCH_MAIN.id}`)).toBe(4);
    const switchedAt = Date.now();
    await branchSelect(page).selectOption(BRANCH_OTHER.id);
    await expect(card(page, 2).getByRole('img', { name: 'Active QR' })).toBeVisible();
    stub.release(`qr:${BRANCH_MAIN.id}`);
    await page.waitForTimeout(1_000);
    const qrReads = stub.reads(/\/branches\/[^/]+\/tables\/[^/]+$/);
    expect(qrReads.filter((call) => call.path.includes(`/branches/${BRANCH_OTHER.id}/tables/table-main`))).toEqual([]);
    expect(qrReads.filter((call) => call.path.includes(`/branches/${BRANCH_MAIN.id}/`) && call.at >= switchedAt)).toEqual([]);
    await expect(page.locator('article')).toHaveCount(1);
  });

  test('an open QR panel and an open session dialog are dismissed by a branch change', async ({ page, context }) => {
    await open(page, context);
    await card(page, 1).getByRole('button', { name: 'More actions for Table 1' }).click();
    await page.getByRole('menuitem', { name: 'View QR' }).click();
    const qrPanel = page.locator('[aria-labelledby="qr-dialog-title"]');
    await expect(qrPanel).toBeVisible();
    await changeBranchUnderModal(page, BRANCH_OTHER.id);
    await expect(qrPanel).toHaveCount(0);
    await expect(card(page, 2)).toBeVisible();

    await changeBranchUnderModal(page, BRANCH_MAIN.id);
    await card(page, 3).getByRole('button', { name: 'Open session' }).click();
    await expect(openDialog(page, 3)).toBeVisible();
    await changeBranchUnderModal(page, BRANCH_OTHER.id);
    await expect(openDialog(page, 3)).toHaveCount(0);
    await expect(card(page, 2)).toBeVisible();
    expect(stub.mutations()).toEqual([]);
  });
});

test('read-only permissions offer no mutation anywhere and send none', async ({ page, context }) => {
  await open(page, context, { permissions: READ_ONLY_PERMISSIONS });
  await expect(page.getByRole('button', { name: 'New Table' })).toHaveCount(0);
  await expect(card(page, 1).getByRole('button', { name: 'Close session' })).toHaveCount(0);
  await expect(card(page, 3).getByRole('button', { name: 'Open session' })).toHaveCount(0);
  await card(page, 1).getByRole('button', { name: 'More actions for Table 1' }).click();
  await expect(page.getByRole('menuitem', { name: 'View QR' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit Table' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await card(page, 1).getByRole('button', { name: 'View session' }).click();
  await expect(drawer(page).getByText('Koshari')).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: 'Close session' })).toHaveCount(0);
  await expect(drawer(page).getByRole('button', { name: 'Start preparing' })).toHaveCount(0);
  expect(stub.mutations()).toEqual([]);
});

for (const locale of ['ar', 'en']) {
  for (const width of [390, 1365]) {
    test(`${locale} at ${width}px: direction, stale-state recovery and the session panel`, async ({ page, context }) => {
      const ar = locale === 'ar';
      await page.setViewportSize({ width, height: 844 });
      await open(page, context, { locale });
      await expect(page.locator('html')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr');
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      expect(await noOverflow(page)).toBe(true);
      const closeLabel = ar ? 'إغلاق الجلسة' : 'Close session';

      stub.state.fail.board = true;
      await page.getByRole('button', { name: ar ? 'تحديث' : 'Refresh', exact: true }).click();
      await expect(page.getByText(ar ? /تعذّر تحديث جلسات الطاولات/ : STALE_BOARD)).toBeVisible();
      await expect(card(page, 1, locale).getByRole('button', { name: closeLabel })).toHaveCount(0);
      expect(await noOverflow(page)).toBe(true);
      stub.state.fail.board = false;
      await page.getByRole('button', { name: ar ? 'إعادة المحاولة' : 'Retry', exact: true }).click();
      await expect(card(page, 1, locale).getByRole('button', { name: closeLabel })).toBeVisible();

      await card(page, 1, locale).getByRole('button', { name: ar ? 'عرض الجلسة' : 'View session' }).click();
      const panel = drawer(page);
      await expect(panel.getByRole('button', { name: closeLabel })).toBeEnabled();
      const box = await panel.boundingBox();
      if (width < 640) {
        expect(Math.round(box.width)).toBe(width);
      } else {
        // T3: sufficient workspace uses an inline split, at the inline end of the grid.
        await expect(panel).not.toHaveAttribute('aria-modal', 'true');
        const gridBox = await page.getByTestId('tables-grid').boundingBox();
        if (ar) expect(box.x + box.width).toBeLessThanOrEqual(gridBox.x + 1);
        else expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(box.x + 1);
      }
      expect(await noOverflow(page)).toBe(true);
      const shots = path.join(process.env.K2_ARTIFACTS, 'screenshots');
      fs.mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: path.join(shots, `tables-t1-${locale}-${width}.png`) });
      expect(stub.mutations()).toEqual([]);
    });
  }
}
