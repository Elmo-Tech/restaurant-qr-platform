/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Freshness pill, tab-visible refetch and poll cadence. These tests use the REAL 10s poll (not the frozen one).
const { test, expect } = require('@playwright/test');
const { openOrders, msg, setVisibility, isListRead, shot } = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

const listReads = () => stub.state.calls.filter(isListRead);

/** Scenario 10a: tab becomes visible -> one list GET; two quick events while that read is held -> still one request. */
test('10a en: visible again refetches once; quick repeated visibility events are single-flight', async ({ page, context }) => {
  ({ stub } = await openOrders(page, context, { freezePoll: false }));
  await page.waitForTimeout(500);
  await setVisibility(page, 'hidden');
  const before = listReads().length;
  await page.waitForTimeout(300);
  expect(listReads()).toHaveLength(before); // going hidden asks for nothing

  await setVisibility(page, 'visible');
  await expect.poll(() => listReads().length).toBe(before + 1);

  stub.hold('list');
  await page.evaluate(() => {
    for (let i = 0; i < 3; i += 1) document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => stub.parkedCount('list')).toBe(1);
  await page.waitForTimeout(600);
  expect(stub.parkedCount('list')).toBe(1); // joined the in-flight read
  expect(listReads()).toHaveLength(before + 2);
  stub.release('list');
  await page.waitForTimeout(600);
  expect(listReads()).toHaveLength(before + 2);
  expect(stub.mutations()).toEqual([]);
});

/** Scenario 10b: the poll pauses while hidden and otherwise runs about every 10s, never doubled. */
test('10b en: poll is paused while hidden and is not duplicated while visible', async ({ page, context }) => {
  test.setTimeout(120_000);
  ({ stub } = await openOrders(page, context, { freezePoll: false }));
  await page.waitForTimeout(500);
  await setVisibility(page, 'hidden');
  const hiddenFrom = listReads().length;
  await page.waitForTimeout(11_500); // longer than one poll period
  expect(listReads()).toHaveLength(hiddenFrom);

  await setVisibility(page, 'visible');
  await expect.poll(() => listReads().length).toBe(hiddenFrom + 1);
  const start = Date.now();
  const marker = listReads().length;
  await page.waitForTimeout(21_000);
  const natural = listReads().slice(marker);
  expect(natural.length).toBeGreaterThanOrEqual(2);
  expect(natural.length).toBeLessThanOrEqual(3);
  for (let i = 1; i < natural.length; i += 1) expect(natural[i].at - natural[i - 1].at).toBeGreaterThan(8_000);
  expect(Date.now() - start).toBeGreaterThan(20_000);
});

/** Freshness pill, fresh and stale, in every locale/width the Phase asks for. */
for (const [locale, width] of [['en', 1365], ['ar', 1365], ['ar', 390], ['en', 390]]) {
  test(`pill ${locale} ${width}: fresh -> stale (last-updated time kept) -> fresh again`, async ({ page, context }) => {
    ({ stub } = await openOrders(page, context, { locale, width }));
    const pill = page.getByTestId('orders-freshness');
    await expect(pill).toBeVisible();
    await expect(pill).not.toHaveAttribute('data-stale', 'true');
    const updatedPrefix = msg(locale, 'orders.updatedAt', { time: '' });
    const freshText = (await pill.innerText()).trim();
    expect(freshText.startsWith(updatedPrefix.trim())).toBe(true);
    const time = freshText.slice(updatedPrefix.trim().length).trim();
    await shot(page, 'freshness-fresh', locale, width);

    stub.state.fail.list = true;
    await page.evaluate(() => window.__firePoll());
    await expect(pill).toHaveAttribute('data-stale', 'true');
    await expect(pill).toHaveText(msg(locale, 'orders.notUpToDate', { time }));
    await expect(page.getByText(msg(locale, 'orders.refreshFailedAt', { time }))).toBeVisible();
    await expect(page.locator('button[data-order-id]').first()).toBeVisible(); // the last list stays on screen
    await shot(page, 'freshness-stale', locale, width);

    stub.state.fail.list = false;
    await page.evaluate(() => window.__firePoll());
    await expect(pill).not.toHaveAttribute('data-stale', 'true');
    await expect(pill).toContainText(updatedPrefix.trim());
  });
}
