/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// One-task Focus on phones (320-430 px): what is on screen, touch targets, navigation, Arabic RTL / English LTR.
const { test, expect } = require('@playwright/test');
const {
  openPhone, enterFocus, card, focusLayer, focusBar, backButton, previousButton, nextButton, primary, positionText,
  bodyOverflowFree, focusedId, height, withModifierOrder, queue, msg, shot, clickTwice, BRANCH_MAIN,
} = require('./helpers.cjs');

let stub;
test.afterEach(async () => { if (stub) await stub.close(); stub = null; });

// Queue order with the extra modifier order: placed first -> first. 51, 42, 33, 25, 18, 14, 9 min; then OFD 55 min.
const SEQUENCE = ['order-ready-mod', 'order-ready-1', 'order-ready-delivery-1', 'order-ready-2', 'order-ready-pickup-1', 'order-ready-delivery-2', 'order-ready-3', 'order-ofd-1'];

for (const locale of ['en', 'ar']) {
  for (const width of [320, 360, 390, 430]) {
    test(`1 ${locale} ${width}: one focused order with position, identity, branch, type, items, modifiers and notes; 48px targets; no overflow`, async ({ page, context }) => {
      ({ stub } = await openPhone(page, context, { locale, width, height: 800, prepare: withModifierOrder }));
      await expect(page.getByTestId('handoff-count-READY')).toHaveText('7');
      expect(await bodyOverflowFree(page)).toBe(true);
      await card(page, 'order-ready-mod').click();
      const layer = focusLayer(page);
      await expect(layer.getByText('Chicken Burger')).toBeVisible();

      // Position and the queue group; the first order has no Previous.
      await expect(positionText(page)).toContainText(msg(locale, 'orders.focus.position', { position: 1, total: 8 }));
      await expect(positionText(page)).toContainText(msg(locale, 'orders.handoff.group.READY'));
      await expect(previousButton(page)).toBeDisabled();
      await expect(nextButton(page)).toBeEnabled();

      // Identity, Branch, type, items, modifiers, notes.
      await expect(layer.getByRole('heading', { name: 'Mona Adel' })).toBeVisible();
      const mainName = locale === 'ar' ? BRANCH_MAIN.translations.find((entry) => entry.locale === 'ar').name : BRANCH_MAIN.name;
      await expect(layer.getByText(mainName).first()).toBeVisible();
      await expect(layer.getByText(msg(locale, 'orders.type.PICKUP')).first()).toBeVisible();
      await expect(layer.getByText('Fries')).toBeVisible();
      await expect(layer.getByText('Size').first()).toBeVisible();
      await expect(layer.getByText('Large')).toBeVisible();
      await expect(layer.getByText('Garlic')).toBeVisible();
      await expect(layer.getByText('Please include extra napkins.')).toBeVisible();

      // Touch targets: Back, Previous, Next and the primary action are all at least 48px tall; the primary is full width.
      for (const control of [backButton(page), previousButton(page), nextButton(page), primary(page)]) {
        expect(await height(control)).toBeGreaterThanOrEqual(47.9);
      }
      const layerBox = await layer.boundingBox();
      const primaryBox = await primary(page).boundingBox();
      expect(primaryBox.width).toBeGreaterThan(layerBox.width - 48);
      expect(await bodyOverflowFree(page)).toBe(true);
      expect(await layer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      // The primary action is in view without scrolling the page (pinned below the scrolling body).
      const viewport = page.viewportSize();
      expect(primaryBox.y + primaryBox.height).toBeLessThanOrEqual(viewport.height + 1);
      if (width === 320 || width === 430) await shot(page, 'focus', locale, width);
    });
  }
}

test('2 en: Previous / Next walk the queue in order, replace the URL entry, and Back goes to the queue', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, { prepare: withModifierOrder }));
  await enterFocus(page, SEQUENCE[0]);
  const historyLength = await page.evaluate(() => history.length);
  for (let index = 1; index < 4; index += 1) {
    await nextButton(page).click();
    await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: index + 1, total: 8 }));
    await expect.poll(() => focusedId(page)).toBe(SEQUENCE[index]);
    await expect(focusLayer(page).getByText('Koshari', { exact: true })).toBeVisible();
    await page.waitForTimeout(950); // past the pause after a step
  }
  expect(await page.evaluate(() => history.length)).toBe(historyLength); // stepping adds no history entries
  await previousButton(page).click();
  await expect.poll(() => focusedId(page)).toBe(SEQUENCE[2]);
  await page.waitForTimeout(950);

  await page.goBack(); // one Back: out of focus, to the queue (not through the orders that were stepped past)
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(page).toHaveURL(/view=handoff$/);
  await expect(queue(page)).toBeVisible();
  expect(stub.mutations()).toEqual([]);
});

test('3 en: the last order has no Next and the OUT_FOR_DELIVERY group follows READY in one sequence', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-3'); // the last READY order
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 6, total: 7 }));
  await nextButton(page).click();
  await expect.poll(() => focusedId(page)).toBe('order-ofd-1');
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 7, total: 7 }));
  await expect(positionText(page)).toContainText(msg('en', 'orders.handoff.group.OUT_FOR_DELIVERY'));
  await expect(nextButton(page)).toBeDisabled();
  await expect(previousButton(page)).toBeEnabled();
});

test('4 en: a double tap on Next is one step, not two', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-1');
  await page.waitForTimeout(1000); // past the pause after opening
  await clickTwice(nextButton(page));
  await page.waitForTimeout(1200);
  await expect.poll(() => focusedId(page)).toBe('order-ready-delivery-1'); // 2nd -> 3rd, never the 4th
  await expect(positionText(page)).toContainText(msg('en', 'orders.focus.position', { position: 2, total: 7 }));
});

test('5 en: Back to queue returns to the queue and focus returns to the card that was opened', async ({ page, context }) => {
  ({ stub } = await openPhone(page, context, {}));
  await enterFocus(page, 'order-ready-2');
  await backButton(page).click();
  await expect(focusLayer(page)).toHaveCount(0);
  await expect(page).toHaveURL(/view=handoff$/);
  await expect(card(page, 'order-ready-2')).toBeFocused();
  await expect(queue(page)).toBeVisible();
});

for (const [locale, expectedFirst] of [['en', 'previous-left'], ['ar', 'previous-right']]) {
  test(`6 ${locale}: Previous / Next and their chevrons follow the reading direction`, async ({ page, context }) => {
    ({ stub } = await openPhone(page, context, { locale, width: 360 }));
    await enterFocus(page, 'order-ready-1');
    const previous = await previousButton(page).boundingBox();
    const next = await nextButton(page).boundingBox();
    if (expectedFirst === 'previous-left') expect(previous.x).toBeLessThan(next.x);
    else expect(previous.x).toBeGreaterThan(next.x);
    await expect(focusBar(page)).toBeVisible();
    await shot(page, 'nav', locale, 360);
  });
}
