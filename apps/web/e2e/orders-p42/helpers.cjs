/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Orders P4.2 (Handoff mode) helpers: everything of the Orders P4.1 harness (stub API, hold / release controls, shipped
 * message lookup, `openOrders`) plus the few Handoff-specific selectors. UI evidence against the in-memory stub only.
 */
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');
const base = require('../orders-p41/helpers.cjs');

const HANDOFF = '?view=handoff';
const tabs = (page, locale = 'en') => page.getByRole('group', { name: base.msg(locale, 'orders.viewsLabel'), exact: true });
const handoffTab = (page, locale = 'en') =>
  tabs(page, locale).getByRole('button', { name: new RegExp(`^${base.msg(locale, 'orders.view.handoff')}`) });
const viewTab = (page, view, locale = 'en') =>
  tabs(page, locale).getByRole('button', { name: new RegExp(`^${base.msg(locale, `orders.view.${view}`)}`) });
const queue = (page) => page.getByTestId('handoff-queue');
const group = (page, status) => page.getByTestId(`handoff-group-${status}`);
/** The order ids of one group's cards, in the order they are shown. */
const groupIds = (page, status) =>
  group(page, status).locator('button[data-order-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-order-id')));
const cardOf = (page, orderId) => page.locator('[data-testid="handoff-card"]').filter({ has: base.card(page, orderId) });

/** Opens Handoff mode directly through its deep link and waits for the queue (or its empty / failed state). */
async function openHandoff(page, context, options = {}) {
  const opened = await base.openOrders(page, context, { search: HANDOFF, awaitCards: false, ...options });
  await expect(queue(page)).toBeVisible({ timeout: 30_000 });
  return opened;
}

async function shot(page, scenario, locale, width) {
  const dir = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `p42-${scenario}-${locale}-${width}.png`) });
}

module.exports = { ...base, HANDOFF, tabs, handoffTab, viewTab, queue, group, groupIds, cardOf, openHandoff, shot };
