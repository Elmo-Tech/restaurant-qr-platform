/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Browser-only fixture; Backend transition and authorization behavior are tested separately.
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, FULL_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');

const detail = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
async function select(page, number) {
  await page.getByRole('article', { name: `Table ${number}`, exact: true }).getByRole('button', { name: 'View session' }).click();
  await expect(detail(page).getByRole('heading', { name: `Table ${number}` })).toBeVisible();
}

for (const outcome of ['success', 'unknown', 'late-read']) {
 test(`returning to a pending order reconciles ${outcome} before another mutation`, async ({ page, context }) => {
  const stub = createStub({ permissions: [...FULL_PERMISSIONS, 'orders.markServed'] });
  crowd(stub);
  stub.state.sessions.find((s) => s.id === 'session-main').rounds[0].order.status = 'READY';
  stub.state.sessions.find((s) => s.id === 'session-n12').rounds[0].order.status = 'READY';
  await stub.listen(Number(process.env.K2_API_PORT));
  let releaseOldRead = () => {};
  let oldReadFinished = Promise.resolve();
  try {
    await page.setViewportSize({ width: 1920, height: 900 });
    await context.addCookies([{ name: 'staff_ui_locale', value: 'en', url: process.env.K2_WEB_ORIGIN }]);
    await page.goto(`/staff/restaurants/${RESTAURANT_ID}/tables`);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    await select(page, 1);
    stub.hold('mutation');
    await detail(page).getByRole('button', { name: 'Mark served' }).click();
    await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
    await select(page, 12);
    if (outcome === 'late-read') {
      let captured = false;
      let markCaptured;
      const oldReadCaptured = new Promise((resolve) => { markCaptured = resolve; });
      const oldReadReleased = new Promise((resolve) => { releaseOldRead = resolve; });
      let finishOldRead;
      oldReadFinished = new Promise((resolve) => { finishOldRead = resolve; });
      await page.route(`**/table-sessions/session-main`, async (route) => {
        if (captured) return route.continue();
        captured = true;
        const response = await route.fetch();
        markCaptured();
        await oldReadReleased;
        await route.fulfill({ response }).catch(() => {});
        finishOldRead();
      });
      await page.getByRole('article', { name: 'Table 1', exact: true }).getByRole('button', { name: 'View session' }).click();
      await oldReadCaptured;
      // The drawer is single-flight: its one initial read is the captured one, so it stays on "Loading"
      // until the write settles (the replacement drawer then reads for itself).
      await expect(detail(page)).toBeVisible();
    } else {
      await select(page, 1);
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1);
      await expect(detail(page).getByRole('button', { name: 'Mark served' })).toBeDisabled();
    }

    // A read performed before settlement cannot establish the outcome.
    stub.hold('detail:session-main');
    const readsBeforeSettlement = stub.reads(/table-sessions\/session-main$/).length;
    stub.state.mutation = { status: outcome === 'unknown' ? 503 : 200, commit: true };
    stub.release('mutation');
    await expect.poll(() => stub.reads(/table-sessions\/session-main$/).length).toBeGreaterThan(readsBeforeSettlement);
    await expect.poll(() => stub.parkedCount('detail:session-main')).toBeGreaterThan(0);
    const pendingAction = detail(page).getByRole('button', { name: 'Mark served' });
    if (await pendingAction.count()) await expect(pendingAction).toBeDisabled();
    expect(stub.mutations().map(({ path, body }) => ({ path, body }))).toEqual([
      { path: `/api/v1/restaurants/${RESTAURANT_ID}/orders/order-main/status`, body: { expectedStatus: 'READY', status: 'SERVED' } },
    ]);
    if (outcome === 'unknown') stub.state.fail.detail = true;
    stub.release('detail:session-main');
    if (outcome === 'unknown') {
      await expect(detail(page).getByRole('button', { name: 'Retry' })).toBeVisible();
      await expect(detail(page).getByRole('button', { name: 'Mark served' })).toHaveCount(0);
      expect(stub.mutations()).toHaveLength(1);
      stub.state.fail.detail = false;
      await detail(page).getByRole('button', { name: 'Retry' }).click();
    }
    await expect(detail(page).getByText('Served', { exact: true })).toBeVisible();
    releaseOldRead();
    await oldReadFinished;
    await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(0);
    await expect(detail(page).getByRole('button', { name: 'Mark served' })).toHaveCount(0);
    expect(stub.mutations()).toHaveLength(1);
  } finally {
    releaseOldRead();
    stub.release('mutation');
    stub.release('detail:session-main');
    await stub.close();
  }
 });
}
