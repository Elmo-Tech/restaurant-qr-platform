/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Handoff queue content: grouping, ordering, counts, identity / context, the order-age wording and the absence of lateness.
const { test, expect } = require('@playwright/test');
const {
  openHandoff, handoffTab, viewTab, queue, groupIds, cardOf, card, firePoll, msg, shot, BRANCH_MAIN, BRANCH_OTHER,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

// createdAt ascending (placed first -> first): 42, 33, 25, 18, 14, 9 minutes old. Out for delivery: 55 minutes old.
const READY_ORDER = ['order-ready-1', 'order-ready-delivery-1', 'order-ready-2', 'order-ready-pickup-1', 'order-ready-delivery-2', 'order-ready-3'];
const OFD_ORDER = ['order-ofd-1'];

for (const [locale, width] of [['en', 1365], ['ar', 1365]]) {
  test(`1 ${locale}: READY first, OUT_FOR_DELIVERY apart, oldest placed first, exact counts, order-age wording`, async ({ page, context }) => {
    ({ stub } = await openHandoff(page, context, { locale, width }));
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await expect(handoffTab(page, locale)).toHaveAttribute('aria-pressed', 'true');

    // Two groups, READY above OUT_FOR_DELIVERY, in the DOM order a screen reader follows.
    const headings = await queue(page).getByRole('heading', { level: 2 }).allInnerTexts();
    expect(headings[0]).toContain(msg(locale, 'orders.handoff.group.READY'));
    expect(headings[1]).toContain(msg(locale, 'orders.handoff.group.OUT_FOR_DELIVERY'));
    expect(await groupIds(page, 'READY')).toEqual(READY_ORDER);
    expect(await groupIds(page, 'OUT_FOR_DELIVERY')).toEqual(OFD_ORDER);

    // Counts are exact (6 READY + 1 OUT_FOR_DELIVERY of the 10 seeded orders); other statuses never appear.
    await expect(page.getByTestId('handoff-count-READY')).toHaveText('6');
    await expect(page.getByTestId('handoff-count-OUT_FOR_DELIVERY')).toHaveText('1');
    await expect(page.getByTestId('handoff-summary')).toContainText(msg(locale, 'orders.handoff.summary', { ready: 6, out: 1 }));
    await expect(handoffTab(page, locale)).toContainText('7');
    for (const hidden of ['order-pending-1', 'order-accepted-1', 'order-served-1']) await expect(card(page, hidden)).toHaveCount(0);

    // The age is labelled as ORDER age, with the explicit note; it is never a "waiting since ready" statement.
    await expect(page.getByTestId('handoff-age-note')).toHaveText(msg(locale, 'orders.handoff.ageNote'));
    const ages = await page.getByTestId('handoff-age').allInnerTexts();
    expect(ages).toHaveLength(7);
    const agePrefix = msg(locale, 'orders.handoff.age', { age: '' }).trim();
    for (const text of ages) expect(text).toContain(agePrefix);
    const body = (await queue(page).innerText()).toLowerCase();
    expect(body).not.toMatch(/\blate\b|overdue|delayed|waiting time|since ready|متأخر|تأخر/);
    await expect(queue(page).locator('.text-destructive, .bg-destructive-soft')).toHaveCount(0);

    await shot(page, 'queue', locale, width);
  });
}

test('2 en: identity, branch, table / customer context and order type on every card', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  const dineIn = cardOf(page, 'order-ready-1');
  await expect(dineIn).toContainText(msg('en', 'orders.card.table', { number: 1 }));
  await expect(dineIn).toContainText(BRANCH_MAIN.name);
  await expect(dineIn).toContainText(msg('en', 'orders.type.DINE_IN'));
  await expect(dineIn).toContainText(msg('en', 'orders.status.READY'));

  const pickup = cardOf(page, 'order-ready-pickup-1');
  await expect(pickup).toContainText('Mona Adel');
  await expect(pickup).toContainText('+201001234567');
  await expect(pickup).toContainText(msg('en', 'orders.type.PICKUP'));

  const delivery = cardOf(page, 'order-ready-delivery-2');
  await expect(delivery).toContainText('Hana Said');
  await expect(delivery).toContainText('Garden Zone');
  await expect(delivery).toContainText(BRANCH_OTHER.name);
  await expect(delivery).toContainText(msg('en', 'orders.type.DELIVERY'));

  const out = cardOf(page, 'order-ofd-1');
  await expect(out).toContainText('Omar Fathy');
  await expect(out).toContainText(msg('en', 'orders.status.OUT_FOR_DELIVERY'));
});

test('3 en: a poll keeps the same order; a newly READY order joins in its createdAt place, never on top', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  const before = await groupIds(page, 'READY');
  await firePoll(page);
  await page.waitForTimeout(600);
  expect(await groupIds(page, 'READY')).toEqual(before);

  // The kitchen finishes the 21-minute-old order: it slots in by placement time (between 25 and 18), not at the top or bottom.
  stub.moveExternally('order-accepted-1', 'READY');
  await firePoll(page);
  await expect(card(page, 'order-accepted-1')).toBeVisible();
  expect(await groupIds(page, 'READY')).toEqual([
    'order-ready-1', 'order-ready-delivery-1', 'order-ready-2', 'order-accepted-1', 'order-ready-pickup-1', 'order-ready-delivery-2', 'order-ready-3',
  ]);
  await expect(page.getByTestId('handoff-count-READY')).toHaveText('7');
  await expect(handoffTab(page)).toContainText('8');
});

test('4 en: Handoff is a mode of Orders (no sidebar item) and Active / Completed / All are unchanged', async ({ page, context }) => {
  ({ stub } = await openHandoff(page, context, {}));
  await expect(page.getByRole('link', { name: /handoff/i })).toHaveCount(0);
  await expect(page).toHaveURL(/\/orders\?view=handoff$/);

  await viewTab(page, 'active').click();
  await expect(page).not.toHaveURL(/view=handoff/);
  await expect(queue(page)).toHaveCount(0);
  await expect(viewTab(page, 'active')).toHaveAttribute('aria-pressed', 'true');
  // The Active view keeps its priority groups and its own filters.
  await expect(page.getByRole('region', { name: msg('en', 'orders.queue.label') })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: new RegExp(msg('en', 'orders.queue.group.needsDecision')) })).toBeVisible();
  await expect(page.getByRole('combobox', { name: msg('en', 'orders.filter.sort') })).toBeVisible();
  await expect(card(page, 'order-pending-1')).toBeVisible();

  await viewTab(page, 'completed').click();
  await expect(card(page, 'order-served-1')).toBeVisible();
  await expect(card(page, 'order-ready-1')).toHaveCount(0);
  await viewTab(page, 'all').click();
  await expect(card(page, 'order-served-1')).toBeVisible();
  await expect(card(page, 'order-ready-1')).toBeVisible();

  await handoffTab(page).click();
  await expect(page).toHaveURL(/view=handoff$/);
  await expect(queue(page)).toBeVisible();
  expect(await groupIds(page, 'READY')).toEqual(READY_ORDER);
});
