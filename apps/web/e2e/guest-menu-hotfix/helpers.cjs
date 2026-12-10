'use strict';
/** Shared scenario list and in-page measurement helpers for the Guest Menu hotfix suite. */

/** Every stock template with its palettes, and every exclusive design: one entry per distinct look. */
const SCENARIOS = [
  'classic', 'list', 'gallery', 'menu', 'floating', 'centered', 'compact', 'editorial',
  'ember-EMBER', 'ember-NOIR', 'ember-COPPER',
  'bloom-ROSE', 'bloom-LILAC', 'bloom-PEACH',
  'brew-FOREST', 'brew-MOCHA', 'brew-SAGE',
  'verde', 'sherbiny', 'makkboz', 'meatlovers',
];
const LANGS = ['en', 'ar'];
const APPEARANCES = ['dark', 'light'];

const NAMES = {
  en: { simple: 'Margherita', burger: 'Chicken burger' },
  ar: { simple: 'مارجريتا', burger: 'برجر الدجاج' },
};
const ARIA = {
  en: {
    add: (n) => `Add ${n}`, more: (n) => `Add one more ${n}`, less: (n) => `Remove one ${n}`, remove: (n) => `Remove ${n} from your order`,
  },
  ar: {
    add: (n) => `إضافة ${n}`, more: (n) => `إضافة ${n} آخر`, less: (n) => `إزالة واحد من ${n}`, remove: (n) => `إزالة ${n} من طلبك`,
  },
};

/**
 * Waits until React has hydrated `locator`'s element (React tags every hydrated host node with `__reactProps$...`).
 * The server HTML shows a control long before its handler exists, and a tap in that window is silently lost; on a cold
 * Node 24 CI runner that raced the one-shot first taps of several specs. Wait for the very control the test taps next.
 */
async function waitForHydration(locator) {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    const hydrated = await locator.first().evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactProps$'))).catch(() => false);
    if (hydrated) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the page did not hydrate within 60 s');
}

/** Fresh browser context per test (Playwright's default), so the cart and cookies always start empty. */
async function openMenu(page, context, baseURL, scenario, lang, appearance, query = '') {
  await context.addCookies([{ name: 'guest_theme', value: appearance, url: baseURL + '/q' }]);
  await page.goto(`/q/${scenario}?lang=${lang}${query}`, { waitUntil: 'domcontentloaded' });
  const add = page.getByRole('button', { name: ARIA[lang].add(NAMES[lang].simple), exact: true }).first();
  await add.waitFor({ timeout: 60_000 });
  await waitForHydration(add);
}

/**
 * The colours a Guest actually sees for `locator`'s text: the computed text colour against the first opaque
 * background found walking up the tree (translucent layers are composited over what is behind them).
 */
async function measure(locator) {
  return locator.evaluate((el) => {
    const parse = (value) => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const blend = (top, bottom) => ({
      r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1,
    });
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const cs = getComputedStyle(node);
      const bg = parse(cs.backgroundColor);
      if (bg && bg.a > 0) { layers.push(bg); if (bg.a === 1) break; }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) base = blend(layers[i], base);
    const cs = getComputedStyle(el);
    let fg = parse(cs.color) ?? { r: 0, g: 0, b: 0, a: 1 };
    fg = blend({ ...fg, a: fg.a * Number(cs.opacity) }, base);
    const lum = ({ r, g, b }) => {
      const f = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const [hi, lo] = [lum(fg), lum(base)].sort((a, b) => b - a);
    const hex = ({ r, g, b }) => '#' + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
    return { ratio: (hi + 0.05) / (lo + 0.05), fg: hex(fg), bg: hex(base), text: (el.textContent || '').trim() };
  });
}


/** The hotfix fixture (stub `+video`): the customer's video product and its neighbours, in both languages. */
const VIDEO = {
  en: {
    cordon: 'Chicken Cordon Bleu', sized: 'Cheese pizza', soldOut: 'Sold-out grill', plain: 'Plain rice',
    long: 'Mixed grill platter for the whole table with every cut we have',
    // The ten add-ons in menu order with their prices; the video picked +25, +60, +60 and the last +80.
    extras: ['Mozzarella', 'Kiri cheese', 'Oriental sausage', 'Sausage', 'Minced beef', 'Baladi sausage', 'Pastrami', 'Salami', 'Crispy chicken', 'Chicken'],
    sizes: { small: 'Small', medium: 'Medium', large: 'Large' }, sizedExtras: ['Extra cheese', 'Mushrooms', 'Olives'],
  },
  ar: {
    cordon: 'فراخ كوردن بلو', sized: 'بيتزا جبنة', soldOut: 'مشويات نفدت', plain: 'أرز سادة',
    long: 'مشاوي مشكلة للعيلة كلها بكل القطعيات اللي عندنا',
    extras: ['جبن موزاريلا', 'جبن كبري', 'سجق شرقي', 'سوسيس', 'لحمة مفرومة', 'سجق بلدي', 'بسطرمة', 'سلامي', 'كرسبي', 'فراخ'],
    sizes: { small: 'صغير', medium: 'وسط', large: 'كبير' }, sizedExtras: ['جبنة إضافية', 'مشروم', 'زيتون'],
  },
};
const CURRENCY = { en: 'EGP', ar: 'ج.م' };
const COPY_AR_EN = {
  en: { updateOrder: 'Update order', edit: (n) => `Edit ${n}`, cart: 'Cart' },
  ar: { updateOrder: 'تحديث الطلب', edit: (n) => `تعديل ${n}`, cart: 'السلة' },
};
const MAKKBOZ_THEME = { dark: 'dark', light: 'light' };

/**
 * Opens the Makkboz fixture. `flags` are stub flags (`video`, `photos`, `promo`); `view` is `CARDS` or `LIST`;
 * `classicScrollbars` forces the always-visible, layout-taking scrollbar of Windows/Linux desktops (the headless
 * shell otherwise shows none), so the 15px gutter is part of every measurement.
 */
async function openMakkboz(page, context, baseURL, { lang = 'ar', appearance = 'light', view = 'CARDS', flags = ['video'], classicScrollbars = false } = {}) {
  await context.addCookies([{ name: 'guest_theme', value: appearance, url: baseURL + '/q' }]);
  await page.goto(`/q/makkboz+${flags.join('+')}?lang=${lang}`, { waitUntil: 'domcontentloaded' });
  // Next's development indicator overlays the bottom-sheet controls; it is absent in production.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' + (classicScrollbars
    ? ' *::-webkit-scrollbar { width: 15px; height: 15px; } *::-webkit-scrollbar-thumb { background: #888; } *::-webkit-scrollbar-track { background: #ddd; }' : '') });
  const card = page.locator('article.m-card').filter({ hasText: VIDEO[lang].cordon }).first();
  await card.waitFor({ timeout: 60_000 });
  await waitForHydration(page.locator('.m-view-switch button').first());
  const root = page.locator('[data-m-theme]').first();
  const current = async () => ({ signature: 'dark', night: 'dark', dark: 'dark', paper: 'light', light: 'light' })[await root.getAttribute('data-m-theme')];
  if ((await current()) !== appearance) {
    await page.getByRole('button', { name: /^(Dark|Light) mode$|^(الوضع الداكن|الوضع الفاتح)$/ }).first().click();
    await expectEventually(async () => (await current()) === appearance);
  }
  // Dev streams HTML before hydration; a tap on the view switch only works once the client has it.
  const wanted = view === 'LIST' ? 1 : 0;
  const switchButton = page.locator('.m-view-switch button').nth(wanted);
  for (let attempt = 0; attempt < 30 && (await switchButton.getAttribute('aria-pressed')) !== 'true'; attempt++) {
    await switchButton.click();
    await page.waitForTimeout(150);
  }
  return page.locator('article.m-card').filter({ hasText: VIDEO[lang].cordon }).first();
}

async function expectEventually(predicate, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await predicate()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('condition not met in time');
}

/** Opens the product sheet with the card's "+" (it needs a choice), retrying until the page has hydrated. */
async function openSheetWithAdd(page, lang, name) {
  const dialog = page.getByRole('dialog');
  await expectEventually(async () => {
    if (await dialog.isVisible()) return true;
    await page.getByRole('button', { name: ARIA[lang].add(name), exact: true }).first().click({ timeout: 2000 }).catch(() => {});
    return dialog.isVisible();
  }, 30_000);
  return dialog;
}

/** One add-on row (the label that wraps the native checkbox) by its exact name. */
function optionRow(dialog, name) {
  return dialog.locator('label').filter({ has: dialog.page().locator('bdi', { hasText: new RegExp(`^${name}$`) }) });
}

/**
 * Geometry of the open product sheet, measured in the page: the dialog panel (which must never scroll itself), the
 * header, the scrolling body, the footer and the first heading, relative to the viewport.
 */
async function sheetMetrics(dialog) {
  // The entry animation is collapsed by reduced motion but not removed: measure only the settled box.
  await dialog.evaluate((panel) => Promise.all([panel, ...panel.querySelectorAll('*')].flatMap((el) => el.getAnimations()).map((a) => a.finished.catch(() => undefined))));
  return dialog.evaluate((panel) => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
    const children = Array.from(panel.children);
    const body = children.find((el) => getComputedStyle(el).overflowY === 'auto');
    const footer = children[children.length - 1];
    const heading = panel.querySelector('#product-sheet-title');
    return {
      panelScrollTop: panel.scrollTop,
      panelScrollHeight: panel.scrollHeight,
      panelClientHeight: panel.clientHeight,
      bodyScrollTop: body.scrollTop,
      bodyClientHeight: body.clientHeight,
      bodyScrollHeight: body.scrollHeight,
      bodyGutter: body.offsetWidth - body.clientWidth,
      panel: rect(panel), body: rect(body), footer: rect(footer), heading: heading ? rect(heading) : null,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      documentScroll: document.scrollingElement.scrollTop,
    };
  });
}

module.exports = { waitForHydration, VIDEO, CURRENCY, COPY_AR_EN, MAKKBOZ_THEME, openMakkboz, expectEventually, openSheetWithAdd, optionRow, sheetMetrics, SCENARIOS, LANGS, APPEARANCES, NAMES, ARIA, openMenu, measure };
