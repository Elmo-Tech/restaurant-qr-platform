/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Shared helpers of the F2 help-assistant specs (not a spec itself: `testMatch` is `*.spec.cjs`).
 * Everything here is UI evidence against the in-memory stub of the Menu suite; it says nothing about the Backend.
 */
const base = require('../menu-m0/helpers.cjs');
const { RESTAURANT_ID, expect, msg } = base;

const BASE = `/staff/restaurants/${RESTAURANT_ID}`;

/** Every grant the help answers look at (an owner-like Membership). */
const ALL = [
  'menu.view', 'menu.manage', 'restaurant.view', 'restaurant.manage', 'branches.view', 'branches.manage',
  'tables.view', 'tables.manage', 'orders.view', 'orders.accept', 'kitchen.view', 'users.view',
  'promotions.view', 'promotions.manage',
];

/** Opens a Staff page under the stub; the shell (and so the launcher) is rendered from `/auth/me` alone. */
async function open(page, context, { path = '/menu', locale = 'en', permissions = ALL, allBranches = true, restaurant, features } = {}) {
  await base.start(context, { locale, permissions, allBranches, restaurant: { ...(restaurant ?? {}), ...(features ? { features } : {}) } });
  await page.goto(`${BASE}${path}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.locator('main').waitFor();
}

const launcher = (page) => page.locator('[data-help-launcher]');
const headerEntry = (page) => page.locator('[data-help-header-entry]');
const dialog = (page, locale = 'en') => page.getByRole('dialog', { name: msg(locale, 'help.title') });
const searchInput = (dialog_) => dialog_.getByRole('textbox');
const answerOf = (dialog_, id) => dialog_.locator(`[data-help-answer="${id}"]`);

/** Opens the panel. Retries the click until the page has hydrated (the first open also compiles the chat chunk). */
async function openPanel(page, locale = 'en', trigger = launcher(page)) {
  const panel = dialog(page, locale);
  await expect(async () => {
    if (!(await panel.isVisible())) await trigger.click({ timeout: 3000 });
    await expect(panel).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 90_000 });
  return panel;
}

/** Types a question and sends it with Enter, like a user. */
async function ask(panel, text) {
  const input = searchInput(panel);
  await input.fill(text);
  await input.press('Enter');
}

const inViewport = async (page, locator, label = 'element') => {
  const box = await locator.boundingBox();
  const size = page.viewportSize();
  expect(box, `${label} has a box`).not.toBeNull();
  expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(size.width + 1);
  expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(size.height + 1);
  return box;
};

const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

module.exports = { ...base, BASE, ALL, open, launcher, headerEntry, dialog, searchInput, answerOf, openPanel, ask, inViewport, intersects };
