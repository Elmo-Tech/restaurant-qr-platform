/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Shared helpers of the Menu & Products M0 specs (not a spec itself: `testMatch` is `*.spec.cjs`).
 * Everything here is UI evidence against the in-memory stub; it says nothing about the Backend.
 */
const fs = require('node:fs');
const path = require('node:path');
const { expect } = require('@playwright/test');
const { createStub, seedImport, pid, ID, RESTAURANT_ID } = require('./stub-api.cjs');

/* ---------------------------------------------------------------- copy */

/**
 * The shipped Staff strings, read from the product source so the specs assert the real wording (and the real
 * Arabic) instead of a copy that can drift. A reworded string is a deliberate product change and fails here loudly.
 */
function loadMessages() {
  const out = { en: {}, ar: {} };
  const dir = path.join(__dirname, '../../src/lib/i18n/messages');
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.ts') && name !== 'index.ts' && name !== 'define.ts')) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    const arAt = source.indexOf('\n  ar: {');
    if (arAt < 0) continue;
    const sections = { en: source.slice(0, arAt), ar: source.slice(arAt) };
    for (const locale of ['en', 'ar']) {
      for (const match of sections[locale].matchAll(/'([\w.]+)':\s*(['"])((?:\\.|(?!\2)[^\\])*)\2/g)) {
        out[locale][match[1]] = match[3].replace(/\\(['"\\])/g, '$1');
      }
    }
  }
  return out;
}
const MESSAGES = loadMessages();

/** The message text for `key` with its `{placeholders}` filled in. */
function msg(locale, key, params = {}) {
  const template = MESSAGES[locale][key];
  if (template === undefined) throw new Error(`Missing message ${locale}:${key}`);
  return template.replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
}

/* ---------------------------------------------------------------- stub lifecycle */

const PAGE = `/staff/restaurants/${RESTAURANT_ID}/menu`;
const NEW_PRODUCT = `${PAGE}/products/new`;
const EDIT = (productId) => `${PAGE}/products/${productId}`;
const IMPORT = `${PAGE}/import`;

let stub = null;
/** The running stub of the current test (set by `start`). */
const current = () => stub;
async function stopStub() { if (stub) await stub.close(); stub = null; }

/**
 * Starts the stub (`before(stub)` may reshape it) and sets the Staff UI language. Does not navigate.
 */
async function start(context, { locale = 'en', before, ...stubOptions } = {}) {
  await stopStub();
  stub = createStub(stubOptions);
  if (before) before(stub);
  await stub.listen(Number(process.env.K2_API_PORT));
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  return stub;
}

/** The Menu workspace, hidden Next error portal included, waiting for the first product row by default. */
async function openMenu(page, context, { query = '', wait = 'list', ...options } = {}) {
  await start(context, options);
  await page.goto(`${PAGE}${query}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  if (wait === 'list') await rows(page).first().waitFor();
  return stub;
}

async function openEditor(page, context, productId, { query = '', wait = true, ...options } = {}) {
  await start(context, options);
  await page.goto(`${EDIT(productId)}${query}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  if (wait) await page.getByRole('button', { name: /^(Save changes|حفظ التغييرات)/ }).waitFor();
  return stub;
}

async function openNew(page, context, { query = '', wait = true, ...options } = {}) {
  await start(context, options);
  await page.goto(`${NEW_PRODUCT}${query}`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  if (wait) await page.locator('#product-name').waitFor();
  return stub;
}

/**
 * The Menu Import workspace (Phase 6A-8) with one seeded job (`importOptions`, see `seedImport`; `status: null` seeds none).
 * Waits for the review's sticky footer when the job is waiting for review, for the processing card when it is being read.
 */
async function openImport(page, context, { importOptions = {}, wait = 'review', before, prepare, ...options } = {}) {
  await start(context, {
    permissions: ['menu.view', 'menu.manage'],
    restaurant: { features: { MENU_IMPORT: true } },
    ...options,
    before: (s) => { if (importOptions.status !== null) seedImport(s, importOptions); before?.(s); },
  });
  if (prepare) await prepare(page);
  await page.goto(IMPORT);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  if (wait === 'review') await page.locator('#import-footer').waitFor();
  return stub;
}

/* ---------------------------------------------------------------- selectors */

/** Every product row of the list (the real `<li data-product-row>`; a read-only member's row has a static indicator, not a switch). */
const rows = (page) => page.locator('li[data-product-row]');
const row = (page, name) => rows(page).filter({ hasText: name });
const rowNames = (page) => rows(page).evaluateAll((els) => els.map((el) => el.querySelector('[dir="auto"]')?.textContent?.trim() ?? ''));
const availabilitySwitch = (page, name, locale = 'en') =>
  page.getByRole('switch', { name: msg(locale, 'menu.products.availabilityAria', { name }) });
const editLink = (page, name, locale = 'en') => page.getByRole('link', { name: msg(locale, 'menu.products.editAria', { name }) });
const categoryButton = (page, name) => page.getByRole('button', { name: new RegExp(`^${name}`) }).filter({ has: page.locator('span[dir="auto"]') });
const allProductsButton = (page, locale = 'en') => page.getByRole('button', { name: new RegExp(`^${msg(locale, 'menu.products.all')}`) });
const searchBox = (page, locale = 'en') => page.getByRole('textbox', { name: msg(locale, 'menu.products.searchAria') });
const statusFilter = (page, locale = 'en') => page.getByRole('combobox', { name: msg(locale, 'menu.products.filterStatus') });
const availabilityFilter = (page, locale = 'en') => page.getByRole('combobox', { name: msg(locale, 'menu.products.filterAvailability') });
const saveButton = (page) => page.getByRole('button', { name: /^(Save changes|حفظ التغييرات)$/ });
const createButton = (page) => page.getByRole('button', { name: /^(Create & Continue|إنشاء ومتابعة)$/ });
/** Alerts that carry text (Next's own route announcer is an always-present empty `role="alert"`). */
const alerts = (page) => page.getByRole('alert').filter({ hasText: /\S/ });
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Saved-state facts of a product as the stub holds them (the source of truth for "what the UI persisted"). */
const saved = (id) => {
  const row = stub.product(id);
  return { name: row.translation.name, description: row.translation.description, price: row.basePrice, status: row.status, availability: row.availability, categoryId: row.categoryId, discount: row.discount };
};

const SHOTS = () => process.env.K2_SHOT_DIR || path.join(process.env.K2_ARTIFACTS, 'screenshots');
const shot = async (page, name, options = {}) => {
  fs.mkdirSync(SHOTS(), { recursive: true });
  await page.screenshot({ path: path.join(SHOTS(), `${name}.png`), ...options });
};

module.exports = {
  expect, msg, PAGE, NEW_PRODUCT, EDIT, IMPORT, ID, pid, RESTAURANT_ID, current, start, stopStub, openMenu, openEditor, openNew, openImport,
  rows, row, rowNames, availabilitySwitch, editLink, categoryButton, allProductsButton, searchBox, statusFilter,
  availabilityFilter, saveButton, createButton, alerts, noOverflow, saved, shot,
};
