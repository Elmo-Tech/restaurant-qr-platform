/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Shared helpers of the Orders P4.1 behavioural specs (not a spec itself: `testMatch` is `*.spec.cjs`).
 * Everything here is UI evidence against the in-memory stub; it says nothing about the Backend.
 */
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');
const stubApi = require('./stub-api.cjs');

const { createStub, seed, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER } = stubApi;
const PAGE_PATH = `/staff/restaurants/${RESTAURANT_ID}/orders`;

/* ---------------------------------------------------------------- copy */

/**
 * The shipped Staff strings, read from the product source so the specs assert the real wording (and the real
 * Arabic diacritics) instead of a copy that can drift. Only `orders.*` and `common.*` keys are needed.
 */
function loadMessages() {
  const out = { en: {}, ar: {} };
  const dir = path.join(__dirname, '../../src/lib/i18n/messages');
  for (const file of ['orders.ts', 'common.ts']) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    const arAt = source.indexOf('\n  ar: {');
    const sections = { en: source.slice(0, arAt), ar: source.slice(arAt) };
    for (const locale of ['en', 'ar']) {
      for (const match of sections[locale].matchAll(/'([\w.]+)':\s*'((?:[^'\\]|\\.)*)'/g)) {
        out[locale][match[1]] = match[2].replace(/\\'/g, "'");
      }
    }
  }
  return out;
}
const MESSAGES = loadMessages();

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The message text for `key` with its `{placeholders}` filled in. */
function msg(locale, key, params = {}) {
  const template = MESSAGES[locale][key];
  if (template === undefined) throw new Error(`Missing message ${locale}:${key}`);
  return template.replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
}

/** A RegExp for a message whose placeholders can be anything (`{status}`, `{time}`...). */
function rx(locale, key) {
  const template = MESSAGES[locale][key];
  if (template === undefined) throw new Error(`Missing message ${locale}:${key}`);
  return new RegExp(template.split(/\{\w+\}/).map(escapeRegExp).join('.+?'));
}

/* --------------------------------------------------------------- setup */

/**
 * Init script, run before the app. Replaces the workspace's 10s poll interval with a manual trigger so a test
 * decides when a poll happens (`window.__firePoll()`); every other timer is untouched. `freeze: false` keeps the real
 * poll (only the cadence test wants it).
 */
function pollControlScript(freeze) {
  if (!freeze) return;
  const original = window.setInterval.bind(window);
  const originalClear = window.clearInterval.bind(window);
  const polls = new Map();
  let next = 1;
  window.setInterval = (callback, delay, ...args) => {
    if (delay === 10000 && typeof callback === 'function') {
      const id = -(next++);
      polls.set(id, callback);
      return id;
    }
    return original(callback, delay, ...args);
  };
  window.clearInterval = (id) => {
    if (typeof id === 'number' && id < 0) polls.delete(id);
    else originalClear(id);
  };
  window.__firePoll = () => { for (const callback of [...polls.values()]) callback(); };
}

/**
 * Opens the Orders page for a fresh stub. Returns `{ stub, locale, width, detail, ... }`.
 * @param {{ locale?: 'en'|'ar', width?: number, height?: number, permissions?: string[], seeded?: boolean,
 *   freezePoll?: boolean, restaurant?: object, branches?: object[], search?: string, awaitCards?: boolean, prepare?: (stub: object) => void }} options
 *   Phase 4.2: `search`: query string for the page (`?view=handoff`); `awaitCards: false`: do not wait for an order card;
 *   `prepare(stub)`: runs after seeding and before the page loads (e.g. to hold the first list read or fail it).
 */
async function openOrders(page, context, options = {}) {
  const {
    locale = 'en', width = 1365, height = 900, seeded = true, freezePoll = true, search = '', awaitCards = true, prepare,
    ...stubOptions
  } = options;
  const stub = createStub(stubOptions);
  if (seeded) seed(stub);
  if (prepare) prepare(stub);
  await stub.listen(Number(process.env.K2_API_PORT));
  await page.setViewportSize({ width, height });
  await page.addInitScript(pollControlScript, freezePoll);
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(`${PAGE_PATH}${search}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  if (awaitCards) await expect(page.locator('button[data-order-id]').first()).toBeVisible({ timeout: 30_000 });
  return { stub, locale, width, detail: detailOf(page) };
}

/** The open order's surface: the split pane on a wide workspace, otherwise the modal dialog. */
const detailOf = (page) => page.getByTestId('order-detail-pane').or(page.getByRole('dialog'));
const card = (page, orderId) => page.locator(`button[data-order-id="${orderId}"]`);

/** Opens an order from its card and waits until its detail (the stub's items) is on screen. */
async function openDetail(page, orderId) {
  await card(page, orderId).click();
  await expect(detailOf(page).getByText('Koshari', { exact: true })).toBeVisible();
}

const actionButton = (page, label) => detailOf(page).getByRole('button', { name: label, exact: true });
const closeDetail = (page, locale = 'en') =>
  detailOf(page).getByRole('button', { name: msg(locale, 'orders.split.closeDetail'), exact: true });

/** Calls recorded by the stub after the first PATCH. */
function afterFirstPatch(stub) {
  const index = stub.state.calls.findIndex((call) => call.method === 'PATCH');
  if (index < 0) throw new Error('No PATCH recorded yet');
  return stub.state.calls.slice(index + 1);
}
const isListRead = (call) => call.method === 'GET' && /\/orders$/.test(call.path);
const isDetailRead = (call, orderId) => call.method === 'GET' && call.path.endsWith(`/orders/${orderId}`);

/** Runs the workspace's ~10s poll now (the poll is frozen unless `freezePoll: false`). */
const firePoll = (page) => page.evaluate(() => window.__firePoll());

/** Pretends the tab is `visible` / `hidden` and tells the page. */
function setVisibility(page, state) {
  return page.evaluate((next) => {
    Object.defineProperty(document, 'visibilityState', { value: next, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** Rapid double activation in one task: what a double tap does before React re-renders. */
function clickTwice(locator) {
  return locator.evaluate((element) => { element.click(); element.click(); });
}

async function shot(page, scenario, locale, width) {
  const dir = process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `p41-${scenario}-${locale}-${width}.png`) });
}

module.exports = {
  PAGE_PATH, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER, stubApi, MESSAGES, msg, rx,
  openOrders, openDetail, detailOf, card, actionButton, closeDetail, afterFirstPatch, isListRead, isDetailRead,
  firePoll, setVisibility, clickTwice, shot,
};
