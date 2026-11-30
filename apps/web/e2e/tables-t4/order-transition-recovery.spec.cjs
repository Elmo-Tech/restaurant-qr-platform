/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Browser-only fixture (stub API); the Backend is not involved. Covers the SessionDrawer order transition's unknown-outcome
// recovery: the same safeguards as the Orders page (Orders P4.1). A write that "commits late" is simulated by editing the
// stub's order status directly; the 20s settle window is a heuristic and is waited out in real time.
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, FULL_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');

const L = {
  en: {
    card: (n) => `Table ${n}`, view: 'View session', served: 'Mark served',
    checking: /The result of this change is not confirmed/, stillSame: /Still Ready at .*the earlier request may still be applied/,
    applied: /The change was saved\. This order is now Served\./, unconfirmed: /Still Ready\. The earlier request could not be confirmed\./,
    stale: /This order was already updated\. Showing the latest state\./, width: 1920,
  },
  ar: {
    card: (n) => `طاولة ${n}`, view: 'عرض الجلسة', served: 'تحديد كمُقدَّم',
    checking: /نتيجة هذا التغيير غير مؤكدة/, stillSame: /ما زال الطلب «.*» في .*قد يكون لا يزال قيد التنفيذ/,
    applied: /تم حفظ التغيير/, unconfirmed: /تعذّر تأكيد الطلب السابق/, stale: /تم تحديث هذا الطلب بالفعل/, width: 390,
  },
};
const detail = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const mainOrder = (stub) => stub.state.sessions.find((s) => s.id === 'session-main').rounds[0].order;
const patches = (stub) => stub.mutations().filter((call) => call.method === 'PATCH');

async function visibility(page, value) {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
}
/** An early re-read, exactly as the tab coming back to the foreground would trigger. */
const rereadNow = async (page) => { await visibility(page, 'hidden'); await visibility(page, 'visible'); };

async function setup(page, context, locale = 'en') {
  const stub = createStub({ permissions: [...FULL_PERMISSIONS, 'orders.markServed'] });
  crowd(stub);
  mainOrder(stub).status = 'READY';
  stub.state.sessions.find((s) => s.id === 'session-n12').rounds[0].order.status = 'READY';
  await stub.listen(Number(process.env.K2_API_PORT));
  await page.setViewportSize({ width: L[locale].width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(`/staff/restaurants/${RESTAURANT_ID}/tables`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await select(page, locale, 1);
  return stub;
}
async function select(page, locale, number) {
  await page.getByRole('article', { name: L[locale].card(number), exact: true }).getByRole('button', { name: L[locale].view }).click();
  await expect(detail(page).getByRole('heading', { name: L[locale].card(number) })).toBeVisible();
}
const served = (page, locale) => detail(page).getByRole('button', { name: L[locale].served });

let stub;
test.afterEach(async () => { if (stub) { stub.release('mutation'); await stub.close(); } stub = null; });

for (const locale of ['en', 'ar']) {
  test(`${locale}: an uncertain transition stays blocked on unchanged early reads, then a late commit is confirmed`, async ({ page, context }) => {
    stub = await setup(page, context, locale);
    stub.state.mutation = { status: 503, commit: false };
    await served(page, locale).click();
    await expect.poll(() => patches(stub).length).toBe(1);
    expect(patches(stub)[0].body).toEqual({ expectedStatus: 'READY', status: 'SERVED' });

    // The immediate re-read shows READY: that is not proof the write failed.
    await expect(detail(page).getByText(L[locale].stillSame)).toBeVisible();
    await expect(served(page, locale)).toBeDisabled();
    // More early reads change nothing.
    for (let i = 0; i < 2; i += 1) {
      const before = stub.reads(/table-sessions\/session-main$/).length;
      await rereadNow(page);
      await expect.poll(() => stub.reads(/table-sessions\/session-main$/).length).toBeGreaterThan(before);
      await expect(served(page, locale)).toBeDisabled();
    }
    expect(patches(stub)).toHaveLength(1);
    await detail(page).screenshot({ path: `${process.env.K2_SHOT_DIR ?? process.env.K2_ARTIFACTS}/t4-order-uncertain-${locale}.png` });

    // The server commits the write after the client gave up. The next read confirms it.
    mainOrder(stub).status = 'SERVED';
    await rereadNow(page);
    await expect(detail(page).getByText(L[locale].applied)).toBeVisible();
    await expect(served(page, locale)).toHaveCount(0);
    expect(patches(stub)).toHaveLength(1);
  });
}

test('a conflict, whichever code carries it, is explained, re-read and never replayed', async ({ page, context }) => {
  stub = await setup(page, context);
  let requests = 0;
  page.on('request', (request) => { if (request.method() === 'PATCH') requests += 1; });
  // ORDER_INVALID_TRANSITION: another waiter already served it, so the Backend rejects the move before expectedStatus.
  await page.route(`**/orders/order-main/status`, async (route) => {
    mainOrder(stub).status = 'SERVED';
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'ORDER_INVALID_TRANSITION', message: 'Invalid transition' } }) });
  });
  await served(page, 'en').click();
  await expect(detail(page).getByText(L.en.stale)).toBeVisible();
  await expect(detail(page).getByText('Served', { exact: true })).toBeVisible();
  await expect(served(page, 'en')).toHaveCount(0);
  expect(requests).toBe(1); // the routed answer never reaches the stub: exactly one request was made, never replayed
});

test('ORDER_STATUS_CHANGED: another waiter served it first; the latest state is shown and the write is not replayed', async ({ page, context }) => {
  stub = await setup(page, context);
  mainOrder(stub).status = 'SERVED'; // changed on the server after the drawer read it
  await served(page, 'en').click();
  await expect(detail(page).getByText(L.en.stale)).toBeVisible();
  await expect(served(page, 'en')).toHaveCount(0);
  expect(patches(stub)).toHaveLength(1);
});

test('switching sessions and returning keeps an uncertain order blocked until a late commit is confirmed', async ({ page, context }) => {
  stub = await setup(page, context);
  stub.hold('mutation');
  await served(page, 'en').click();
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);

  // Staff open another table while the write is still in flight; it then ends with no answer.
  await select(page, 'en', 12);
  stub.state.mutation = { status: 503, commit: false };
  stub.release('mutation');
  await expect.poll(() => patches(stub).length).toBe(1);

  // Back to the first table: its order is still READY, the earlier write may still land, nothing is actionable.
  await select(page, 'en', 1);
  await expect(detail(page).getByText(L.en.stillSame)).toBeVisible();
  await expect(served(page, 'en')).toBeDisabled();
  // Closing and reopening the panel changes nothing.
  await detail(page).getByRole('button', { name: 'Close panel' }).click();
  await select(page, 'en', 1);
  await expect(detail(page).getByText(L.en.stillSame)).toBeVisible();
  await expect(served(page, 'en')).toBeDisabled();
  expect(patches(stub)).toHaveLength(1);

  // The write commits late: the next read confirms it.
  mainOrder(stub).status = 'SERVED';
  await rereadNow(page);
  await expect(detail(page).getByText(L.en.applied)).toBeVisible();
  await expect(served(page, 'en')).toHaveCount(0);
  expect(patches(stub)).toHaveLength(1);
});

test('only a read after the 20s settle window releases an uncertain order, and never as "failed"', async ({ page, context }) => {
  test.setTimeout(120_000);
  stub = await setup(page, context);
  stub.state.mutation = { status: 503, commit: false };
  const failedAt = Date.now();
  await served(page, 'en').click();
  await expect(detail(page).getByText(L.en.stillSame)).toBeVisible();
  await expect(served(page, 'en')).toBeDisabled();

  // Still inside the window: another unchanged read keeps it blocked.
  await rereadNow(page);
  await expect(served(page, 'en')).toBeDisabled();

  // The window is a heuristic: after it, an unchanged read frees the action but does not claim the write failed.
  const remaining = 20_000 + 500 - (Date.now() - failedAt);
  if (remaining > 0) await page.waitForTimeout(remaining);
  await rereadNow(page);
  await expect(detail(page).getByText(L.en.unconfirmed)).toBeVisible();
  await expect(served(page, 'en')).toBeEnabled();
  expect(patches(stub)).toHaveLength(1);
});
