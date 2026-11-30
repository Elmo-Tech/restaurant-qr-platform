/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// UI behaviour of a handoff write whose result is not known. Backend durability is not evidenced here.
const { test, expect } = require('@playwright/test');
const {
  openOrders, openDetail, detailOf, actionButton, firePoll, msg, rx, shot,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const served = (locale) => msg(locale, 'orders.action.markServed');

/**
 * Taps "Mark served" with the write hanging server-side and the re-reads parked, then waits for the REAL 15s client
 * write timeout. The reads are parked (for far less than their own 10s timeout) so the "checking" notice, which a
 * quick read would replace with "still ..." within milliseconds, stays observable.
 */
async function hangUntilChecking(page, context, { locale, width }) {
  ({ stub } = await openOrders(page, context, { locale, width }));
  await openDetail(page, 'order-ready-1', locale);
  const detail = detailOf(page);
  const button = actionButton(page, served(locale));
  await expect(button).toBeEnabled();

  stub.hold('mutation');
  stub.hold('detail:order-ready-1');
  stub.hold('list');
  const tapped = Date.now();
  await button.click();
  await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
  await expect(detail.getByText(rx(locale, 'orders.recovery.checking'))).toBeVisible({ timeout: 25_000 });
  const checkingAt = Date.now();
  // It really waited for the 15s write timeout (not an earlier, shorter bound).
  expect(checkingAt - tapped).toBeGreaterThanOrEqual(14_000);
  await expect(button).toBeDisabled(); // the order stays blocked
  await expect.poll(() => stub.parkedCount('list')).toBe(1);
  await expect.poll(() => stub.parkedCount('detail:order-ready-1')).toBe(1);
  expect(stub.mutations()).toHaveLength(1);
  return { detail, button, checkingAt };
}

/** Lets the parked re-reads answer: the order is still READY, which is not proof that the write never lands. */
async function answerReadsStillSame(locale, detail, button) {
  stub.release('detail:order-ready-1');
  stub.release('list');
  await expect(detail.getByText(rx(locale, 'orders.recovery.stillSame'))).toBeVisible();
  await expect(button).toBeDisabled();
}

/** Scenario 3 (never commits), including the Arabic phone modal and the screenshots. */
for (const [locale, width] of [['en', 1365], ['ar', 390]]) {
  test(`3 ${locale} ${width}: write never commits -> checking, still-same, unconfirmed only after the 20s settle window`, async ({ page, context }) => {
    test.setTimeout(150_000);
    const { detail, button, checkingAt } = await hangUntilChecking(page, context, { locale, width });
    await shot(page, 'checking', locale, width);

    await answerReadsStillSame(locale, detail, button);
    // The hung request finally ends without having changed anything.
    stub.state.mutation = { status: 503, commit: false };
    stub.release('mutation');
    await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(503);
    await shot(page, 'stillsame', locale, width);

    // A read inside the settle window cannot release the order, and never claims "not applied".
    await page.waitForTimeout(10_000);
    await firePoll(page);
    await expect.poll(() => stub.reads(/\/orders$/).length).toBeGreaterThan(2);
    await expect(detail.getByText(rx(locale, 'orders.recovery.stillSame'))).toBeVisible();
    await expect(button).toBeDisabled();
    expect(stub.mutations()).toHaveLength(1);

    // First read STARTED at least 20s after the failure (the failure was recorded no later than `checkingAt`).
    await page.waitForTimeout(Math.max(0, checkingAt + 20_500 - Date.now()));
    await firePoll(page);
    await expect(detail.getByText(rx(locale, 'orders.recovery.unconfirmed'))).toBeVisible();
    await expect(detail.getByText(/not applied|did not (happen|apply)/i)).toHaveCount(0);
    await expect(button).toBeEnabled(); // released, with the warning
    await shot(page, 'unconfirmed', locale, width);
    expect(stub.mutations()).toHaveLength(1); // nothing was replayed on its own

    // Only an explicit tap sends the second write.
    stub.state.mutation = { status: 200, commit: true };
    await button.click();
    await expect.poll(() => stub.mutations().length).toBe(2);
    expect(stub.mutations()[1].body).toEqual({ expectedStatus: 'READY', status: 'SERVED' });
    await expect(actionButton(page, served(locale))).toHaveCount(0);
  });
}

/** Scenario 3: the hung write commits late; the next read confirms it as applied. */
test('3 en: write commits after the client gave up -> next read confirms "applied"', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { detail, button } = await hangUntilChecking(page, context, { locale: 'en', width: 1365 });
  await answerReadsStillSame('en', detail, button);
  stub.release('mutation'); // default switch: 200, commit -> applied on the server only now
  await expect.poll(() => stub.mutations()[0]?.answer?.status).toBe(200);
  await expect(detail.getByText(rx('en', 'orders.recovery.stillSame'))).toBeVisible(); // nothing re-read yet
  await firePoll(page);
  await expect(detail.getByText(msg('en', 'orders.recovery.applied', { status: msg('en', 'orders.status.SERVED') }))).toBeVisible();
  await expect(actionButton(page, served('en'))).toHaveCount(0);
  await expect(detail.getByText(rx('en', 'orders.recovery.unconfirmed'))).toHaveCount(0);
  expect(stub.mutations()).toHaveLength(1);
});

/** Scenario 4: a 503 whose write was applied. */
for (const [locale, width] of [['en', 1365], ['ar', 1365]]) {
  test(`4 ${locale}: 503 with the write committed -> confirmed applied after the read, one PATCH`, async ({ page, context }) => {
    ({ stub } = await openOrders(page, context, { locale, width }));
    await openDetail(page, 'order-ready-1', locale);
    stub.state.mutation = { status: 503, commit: true };
    await actionButton(page, served(locale)).click();
    const detail = detailOf(page);
    await expect(detail.getByText(msg(locale, 'orders.recovery.applied', { status: msg(locale, 'orders.status.SERVED') }))).toBeVisible();
    await expect(actionButton(page, served(locale))).toHaveCount(0);
    expect(stub.mutations()).toHaveLength(1);
    expect(stub.mutations()[0].answer.status).toBe(503);
    await firePoll(page);
    await page.waitForTimeout(800);
    expect(stub.mutations()).toHaveLength(1);
  });
}

/** Scenario 5: the recovery reads fail too: actions stay disabled, Retry is offered, the freshness pill says so. */
test('5 en: reads fail after an unknown outcome -> blocked, Retry, stale pill; Retry recovers', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, {}));
  await openDetail(page, 'order-ready-1');
  const detail = detailOf(page);
  const pill = page.getByTestId('orders-freshness');
  await expect(pill).not.toHaveAttribute('data-stale', 'true');
  const freshText = await pill.innerText();

  stub.state.mutation = { status: 503, commit: true };
  stub.state.fail.detail = true;
  stub.state.fail.list = true;
  await actionButton(page, served('en')).click();

  await expect(detail.getByText(rx('en', 'orders.recovery.checking'))).toBeVisible();
  await expect(detail.getByRole('button', { name: msg('en', 'common.retry'), exact: true })).toBeVisible();
  await expect(actionButton(page, served('en'))).toBeDisabled();
  await expect(pill).toHaveAttribute('data-stale', 'true');
  const staleTime = freshText.slice(msg('en', 'orders.updatedAt', { time: '' }).length);
  await expect(pill).toHaveText(msg('en', 'orders.notUpToDate', { time: staleTime }));
  await expect(page.getByText(msg('en', 'orders.refreshFailedAt', { time: staleTime }))).toBeVisible();
  await page.waitForTimeout(800);
  expect(stub.mutations()).toHaveLength(1); // no replay while blind

  stub.state.fail.detail = false;
  stub.state.fail.list = false;
  await detail.getByRole('button', { name: msg('en', 'common.retry'), exact: true }).click();
  await expect(detail.getByText(msg('en', 'orders.recovery.applied', { status: msg('en', 'orders.status.SERVED') }))).toBeVisible();
  await expect(actionButton(page, served('en'))).toHaveCount(0);
  await firePoll(page);
  await expect(pill).not.toHaveAttribute('data-stale', 'true');
  expect(stub.mutations()).toHaveLength(1);
});
