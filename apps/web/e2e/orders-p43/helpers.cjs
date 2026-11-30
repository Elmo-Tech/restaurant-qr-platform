/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Orders P4.3 (Mobile One-task Focus) helpers: everything of the Handoff (P4.2) and Orders P4.1 harness plus the
 * few phone-focus selectors. UI evidence against the in-memory stub only.
 */
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');
const base = require('../orders-p42/helpers.cjs');

const focusLayer = (page) => page.getByRole('dialog');
const focusBar = (page) => page.getByTestId('handoff-focus-bar');
const backButton = (page) => page.getByTestId('handoff-focus-back');
const previousButton = (page) => page.getByTestId('handoff-focus-previous');
const nextButton = (page) => page.getByTestId('handoff-focus-next');
const primary = (page) => page.getByTestId('order-primary-action');
const positionText = (page) => page.getByTestId('handoff-focus-position');
const notice = (page) => page.getByTestId('handoff-focus-notice');
const bodyOverflowFree = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** The id of the order in focus, read from the URL (`?view=handoff&order=<id>`). */
const focusedId = (page) => new URL(page.url()).searchParams.get('order');
const height = async (locator) => (await locator.boundingBox()).height;

/** An older READY pickup order whose items carry modifiers and whose customer left a note. */
function withModifierOrder(stub) {
  const { makeOrder } = base.stubApi;
  stub.state.orders.push(makeOrder({
    id: 'order-ready-mod', status: 'READY', type: 'PICKUP', minutesAgo: 51,
    customer: { name: 'Mona Adel', phone: '+201001234567', notes: 'Please include extra napkins.' },
    items: [['Chicken Burger', 9500, 1, [
      { groupName: 'Size', optionName: 'Large', priceAdjustment: '10.00' },
      { groupName: 'Sauce', optionName: 'Garlic', priceAdjustment: '0.00' },
    ]], ['Fries', 3000, 2]],
  }));
}

async function shot(page, scenario, locale, width) {
  const dir = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `p43-${scenario}-${locale}-${width}.png`) });
}

/** Opens Handoff mode on a phone-sized screen. */
const openPhone = (page, context, options = {}) =>
  base.openHandoff(page, context, { width: 390, height: 844, ...options });

/** Opens one order from its queue card into One-task Focus and waits for its detail. */
async function enterFocus(page, orderId) {
  await base.card(page, orderId).click();
  await expect(focusLayer(page)).toBeVisible();
  await expect(focusBar(page)).toBeVisible();
  await expect(focusLayer(page).getByText('Koshari', { exact: true }).or(focusLayer(page).getByText('Chicken Burger'))).toBeVisible();
}

module.exports = {
  ...base, focusLayer, focusBar, backButton, previousButton, nextButton, primary, positionText, notice, bodyOverflowFree,
  focusedId, height, withModifierOrder, shot, openPhone, enterFocus,
};
