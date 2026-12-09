/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this as CommonJS. */
'use strict';
/**
 * 6A-10 design review: screenshots + DOM measurements of the CURRENT Staff Menu workspace and Product editor.
 * Read-only against application code. Real Next.js UI, stub API (see fixtures.cjs). No claims about the Backend.
 */
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('@playwright/test');
const { createStub } = require(path.resolve(__dirname, '../../../../../../apps/web/e2e/menu-m0/stub-api.cjs'));
const { build, modifierData, P, CAT, MENU, RESTAURANT_ID } = require('./fixtures.cjs');

const OUT = process.env.K2_SHOT_DIR;
fs.mkdirSync(OUT, { recursive: true });
const PAGE = `/staff/restaurants/${RESTAURANT_ID}/menu`;
const EDIT = (id, q = '') => `${PAGE}/products/${id}${q}`;
const WIDTHS = [{ w: 1365, h: 768 }, { w: 1440, h: 900 }, { w: 1920, h: 1080 }];
const measurements = {};

const SVG = (n) => {
  const hues = [18, 32, 8, 120, 340, 48]; const h = hues[n % hues.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><radialGradient id="g" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="hsl(${h},70%,62%)"/><stop offset="1" stop-color="hsl(${h},60%,30%)"/></radialGradient></defs><rect width="400" height="300" fill="url(#g)"/><circle cx="200" cy="155" r="105" fill="#f6efe6"/><circle cx="200" cy="155" r="80" fill="hsl(${h},65%,48%)"/><circle cx="170" cy="130" r="22" fill="hsl(${h + 20},70%,70%)" opacity=".8"/><circle cx="228" cy="172" r="26" fill="hsl(${h - 10},60%,35%)" opacity=".8"/></svg>`;
};

async function open(browser, context, { w, h, locale = 'en', url, stubOptions = {} }) {
  const stub = createStub({ catalogue: build(), restaurant: { name: 'Nile Grill House' }, ...stubOptions });
  const variants = stub.state.variantsByProduct;
  for (const list of Object.values(variants)) for (const v of list) { stub.state.variantTranslations[v.id] = { ar: { locale: 'ar', name: v.ar } }; }
  await stub.listen(Number(process.env.K2_API_PORT));
  const mods = modifierData();
  const page = await context.newPage();
  await page.setViewportSize({ width: w, height: h });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  const cors = { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' };
  await page.route('**/media/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: cors, body: SVG(Number((route.request().url().match(/review-(\d+)/) || [0, 1])[1])) }));
  const modRoute = /\/products\/([^/]+)\/modifier-groups(?:\/([^/]+))?(?:\/options\/([^/]+))?(\/translations)?$/;
  await page.route(modRoute, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE' } });
    if (req.method() !== 'GET') return route.continue();
    const [, productId, groupId, optionId, tr] = req.url().match(modRoute);
    const groups = mods[productId] ?? [];
    const strip = (g) => ({ ...g, ar: undefined, arHelper: undefined, options: g.options.map((o) => ({ ...o, ar: undefined })) });
    let data = groups.map(strip);
    if (groupId && tr && !optionId) { const g = groups.find((x) => x.id === groupId); data = g ? [{ locale: 'ar', name: g.ar, helperText: g.arHelper }] : []; }
    if (groupId && optionId && tr) { const o = groups.flatMap((x) => x.options).find((x) => x.id === optionId); data = o ? [{ locale: 'ar', name: o.ar }] : []; }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ data }) });
  });
  await page.goto(url);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  return { page, stub };
}

/** Rectangles of the structural pieces, so width claims in the review are measured, not estimated. */
async function measure(page) {
  return page.evaluate(() => {
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y + window.scrollY), w: Math.round(b.width), h: Math.round(b.height) }; };
    const q = (s) => document.querySelector(s);
    const sections = {};
    document.querySelectorAll('[id^="product-section-"]').forEach((el) => { sections[el.id.replace('product-section-', '')] = r(el); });
    const form = q('form');
    const header = form?.firstElementChild;
    const grid = form?.querySelector(':scope > div.grid');
    return {
      viewport: { w: window.innerWidth, h: window.innerHeight }, documentHeight: document.documentElement.scrollHeight,
      sidebar: r(q('aside')), main: r(q('main')), form: r(form), stickyHeader: r(header),
      editorColumn: r(grid?.children[0]), previewAside: r(grid?.children[1]), sections,
      gridTemplate: grid ? getComputedStyle(grid).gridTemplateColumns : null,
      hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
}

/** A dev-server recompile or a slow first paint can leave a page blank: wait, then reload once before failing. */
async function ready(page, selector, timeout = 45_000) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { await page.locator(selector).first().waitFor({ timeout }); return; } catch (error) { if (attempt === 2) throw error; await page.reload(); await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' }); }
  }
}
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(OUT, `${name}.png`), ...opts });

// A failed test restarts the worker (module state is lost), so merge into the file after every test.
test.afterEach(() => {
  const file = path.join(OUT, 'measurements.json');
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, JSON.stringify({ ...previous, ...measurements }, null, 2));
});

test('workspace list at each width', async ({ browser, context }) => {
  for (const { w, h } of WIDTHS) {
    const { page, stub } = await open(browser, context, { w, h, url: `${PAGE}?menu=${MENU}&category=${CAT.burgers}` });
    await ready(page, 'li[data-product-row]');
    await page.waitForTimeout(600);
    await shot(page, `list-${w}`);
    measurements[`list-${w}`] = await page.evaluate(() => {
      const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
      const row = document.querySelector('li[data-product-row]');
      return { main: r(document.querySelector('main')), sidebar: r(document.querySelector('aside')), grid: r(document.querySelector('main div.grid')), row: r(row), rail: r(document.querySelector('main div.grid > *:first-child')), list: r(document.querySelector('main div.grid > *:last-child')) };
    });
    await page.close(); await stub.close(); await new Promise((r) => setTimeout(r, 500));
  }
});

for (const { w, h } of WIDTHS) {
  test(`complex editor ${w}`, async ({ browser, context }) => {
    const { page, stub } = await open(browser, context, { w, h, url: EDIT(P.combo, `?menu=${MENU}&category=${CAT.burgers}`) });
    await ready(page, '#product-name');
    await page.getByText('Smoked bacon').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1200);
    await shot(page, `editor-combo-${w}-top`);
    measurements[`editor-combo-${w}`] = await measure(page);
    await shot(page, `editor-combo-${w}-full`, { fullPage: true });
    for (const id of ['sizes', 'addons', 'suggestions']) {
      await page.locator(`#product-section-${id}`).scrollIntoViewIfNeeded();
      await page.evaluate((s) => document.getElementById(`product-section-${s}`).scrollIntoView({ block: 'start' }), id);
      await page.waitForTimeout(400);
      await shot(page, `editor-combo-${w}-${id}`);
    }
    await page.close(); await stub.close(); await new Promise((r) => setTimeout(r, 500));
  });
}

test('other products at 1440', async ({ browser, context }) => {
  for (const [name, id] of [['pizza', P.pizza], ['platter', P.platter], ['lemonade', P.lemonade], ['hidden', P.hidden]]) {
    const { page, stub } = await open(browser, context, { w: 1440, h: 900, url: EDIT(id) });
    await ready(page, '#product-name');
    await page.waitForTimeout(1500);
    await shot(page, `editor-${name}-1440-top`);
    await shot(page, `editor-${name}-1440-full`, { fullPage: true });
    measurements[`editor-${name}-1440`] = await measure(page);
    await page.close(); await stub.close(); await new Promise((r) => setTimeout(r, 500));
  }
});

test('arabic RTL editor and list', async ({ browser, context }) => {
  const { page, stub } = await open(browser, context, { w: 1440, h: 900, locale: 'ar', url: EDIT(P.combo, `?menu=${MENU}&category=${CAT.burgers}`) });
  await ready(page, '#product-name');
  await page.waitForTimeout(2000);
  await shot(page, 'editor-combo-ar-1440-top');
  await shot(page, 'editor-combo-ar-1440-full', { fullPage: true });
  measurements['editor-combo-ar-1440'] = await measure(page);
  await page.goto(`${PAGE}?menu=${MENU}&category=${CAT.burgers}`);
  await ready(page, 'li[data-product-row]');
  await page.waitForTimeout(600);
  await shot(page, 'list-ar-1440');
  await page.close(); await stub.close(); await new Promise((r) => setTimeout(r, 500));
});

test('mobile and tablet', async ({ browser, context }) => {
  for (const { w, h, name } of [{ w: 390, h: 844, name: '390' }, { w: 768, h: 1024, name: '768' }, { w: 1024, h: 768, name: '1024' }]) {
    const { page, stub } = await open(browser, context, { w, h, url: `${PAGE}?menu=${MENU}&category=${CAT.burgers}` });
    await ready(page, 'li[data-product-row]');
    await page.waitForTimeout(600);
    await shot(page, `list-${name}`);
    await page.goto(EDIT(P.combo, `?menu=${MENU}&category=${CAT.burgers}`));
    await ready(page, '#product-name');
    await page.waitForTimeout(1800);
    await shot(page, `editor-combo-${name}-top`);
    await shot(page, `editor-combo-${name}-full`, { fullPage: true });
    measurements[`editor-combo-${name}`] = await measure(page);
    await page.close(); await stub.close(); await new Promise((r) => setTimeout(r, 500));
  }
});

test('preview, translation and discount views at 1440', async ({ browser, context }) => {
  const { page, stub } = await open(browser, context, { w: 1440, h: 900, url: EDIT(P.combo, `?menu=${MENU}&category=${CAT.burgers}`) });
  await ready(page, '#product-name');
  await page.getByText('Smoked bacon').first().waitFor({ timeout: 30_000 });
  await page.getByRole('button', { name: /Product page/ }).click().catch(() => page.getByText('Product page').first().click());
  await page.waitForTimeout(800);
  await shot(page, 'editor-combo-1440-preview-product-page');
  await page.getByRole('button', { name: /العربية/ }).first().click().catch(() => {});
  await page.waitForTimeout(800);
  await shot(page, 'editor-combo-1440-translation-ar');
  await page.evaluate(() => document.getElementById('product-section-pricing').scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  await shot(page, 'editor-combo-1440-pricing-discount');
  await page.close(); await stub.close();
});

test('all-products list at 1440', async ({ browser, context }) => {
  const { page, stub } = await open(browser, context, { w: 1440, h: 900, url: `${PAGE}?menu=${MENU}&category=all` });
  await ready(page, 'li[data-product-row]');
  await page.waitForTimeout(600);
  await shot(page, 'list-all-1440');
  await shot(page, 'list-all-1440-full', { fullPage: true });
  await page.close(); await stub.close();
});
