/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
const { test, expect } = require('@playwright/test');
const {
  ARIA, NAMES, CURRENCY, VIDEO, openMenu, openMakkboz, openSheetWithAdd, sheetMetrics, expectEventually,
} = require('./helpers.cjs');

/**
 * Deep native controls in the three Guest overlays that hide a checkbox / radio with `sr-only`: the Offer sheet (SINGLE
 * radios, MULTI steppers), and the Cart / Checkout drawer (pickup Branch radios, delivery Area radios).
 *
 * Root cause pinned here: a visually hidden input is `position: absolute`; when its label is not positioned, the input's
 * containing block is the full-screen overlay, OUTSIDE the scrolling body, so focusing a deep option makes the browser
 * scroll the (overflow: hidden) dialog PANEL itself: the header slides away and a blank band opens under the footer.
 * The fix is `relative` on every label that wraps such an input -- the shared Sheet overflow is NOT changed. These specs
 * drive the controls with the real keyboard and assert, for each: the panel never scrolls, the footer stays on the
 * panel's bottom edge, the page behind does not move, the focused row is visible inside the scrolling body and its focus
 * ring is drawn, and the Backend-style quote (fixture) still prices the choice.
 */

// Chromium headless hides scrollbars by default; a desktop Guest has classic, layout-taking ones.
test.use({
  launchOptions: {
    ignoreDefaultArgs: ['--hide-scrollbars'],
    ...(process.env.GH_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GH_CHROMIUM_EXECUTABLE } : {}),
  },
});

const VIEWPORTS = [
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'phone 320', width: 320, height: 568 },
  { name: 'desktop 1280', width: 1280, height: 800 },
];
const COPY = {
  en: {
    viewOrder: /^View order/, add: 'Add to order', continue: 'Continue', delivery: 'Delivery',
    branch: 'Choose a branch', area: 'Choose your area',
    mains: 'Chef special', side: 'Garlic bread',
  },
  ar: {
    viewOrder: /^عرض الطلب/, add: 'أضف إلى الطلب', continue: 'متابعة', delivery: 'توصيل',
    branch: 'اختر الفرع', area: 'اختر منطقتك',
    mains: 'طبق الشيف', side: 'عيش بالثوم',
  },
};
const LAST_BRANCH = { en: 'Zamalek Branch', ar: 'فرع الزمالك' };
const LAST_ZONE = { en: '6th of October', ar: 'السادس من أكتوبر' };
// The offer sheet's own stepper labels (offers-copy.ts `increaseOption`).
const INCREASE = { en: (n) => `Add one ${n}`, ar: (n) => `زِد واحدًا من ${n}` };
const money = (lang, amount) => new RegExp(`${amount}(\\.00)?\\s*${CURRENCY[lang].replace('.', '\\.')}`);

async function open(page, context, baseURL, scenario, lang, appearance, viewport) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await openMenu(page, context, baseURL, scenario, lang, appearance);
  // Next's development indicator overlays the bottom-sheet controls; it is absent in production.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; } *::-webkit-scrollbar { width: 15px; height: 15px; } *::-webkit-scrollbar-thumb { background: #888; } *::-webkit-scrollbar-track { background: #ddd; }' });
}

/** Everything that must hold in every state of an overlay: one stable box, the footer on the bottom edge. */
function expectStable(metrics, label, pageScroll) {
  expect(metrics.panelScrollTop, `${label}: the dialog panel itself scrolled`).toBe(0);
  expect(metrics.documentScroll, `${label}: the page behind scrolled`).toBe(pageScroll);
  expect(Math.abs(metrics.footer.bottom - metrics.panel.bottom), `${label}: blank band below the footer`).toBeLessThanOrEqual(1);
  expect(metrics.body.top, `${label}: header scrolled away / body not under the header`).toBeGreaterThanOrEqual(metrics.panel.top);
  expect(metrics.panel.top, `${label}: sheet clipped at the top`).toBeGreaterThanOrEqual(-1);
  expect(metrics.panel.bottom, `${label}: sheet clipped at the bottom`).toBeLessThanOrEqual(metrics.viewport.height + 1);
}

/** Presses Tab until `match(element)` is true for the focused element (real keyboard traversal, no programmatic focus). */
async function tabTo(page, describe, match, max = 80) {
  for (let step = 0; step < max; step++) {
    const focused = await page.evaluate(describe);
    if (focused && match(focused)) return focused;
    await page.keyboard.press('Tab');
  }
  throw new Error('keyboard focus never reached the expected control');
}
const describeFocus = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  return { tag: el.tagName, type: el.getAttribute('type'), name: el.getAttribute('name'), label: el.getAttribute('aria-label') };
};

/**
 * The focused radio's row is fully inside the scrolling body (not hidden behind the header or the footer) and draws a
 * visible focus ring (the `has-[:focus-visible]` outline on its label).
 */
async function expectFocusedRowVisible(page, dialog, label) {
  const result = await page.evaluate(() => {
    const input = document.activeElement;
    const row = input.closest('label');
    const dialogEl = input.closest('[role="dialog"]');
    const body = Array.from(dialogEl.children).find((el) => getComputedStyle(el).overflowY === 'auto');
    const r = row.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const ring = getComputedStyle(row);
    return {
      inside: r.top >= b.top - 1 && r.bottom <= b.bottom + 1, rowTop: r.top, rowBottom: r.bottom, bodyTop: b.top, bodyBottom: b.bottom,
      outlineStyle: ring.outlineStyle, outlineWidth: parseFloat(ring.outlineWidth), position: ring.position, text: row.textContent.trim(),
    };
  });
  expect(result.position, `${label}: the label wrapping the hidden input must be positioned`).toBe('relative');
  expect(result.inside, `${label}: focused row not fully visible in the body (${JSON.stringify(result)})`).toBe(true);
  expect(result.outlineStyle, `${label}: no visible focus ring`).not.toBe('none');
  expect(result.outlineWidth, `${label}: focus ring too thin`).toBeGreaterThanOrEqual(2);
  return result;
}

async function openOffer(page) {
  const dialog = page.getByRole('dialog');
  await expectEventually(async () => {
    if (await dialog.isVisible()) return true;
    await page.locator('[data-offer-card]').first().click({ timeout: 2000 }).catch(() => {});
    return dialog.isVisible();
  }, 30_000);
  return dialog;
}

for (const viewport of VIEWPORTS) {
  for (const lang of ['en', 'ar']) {
    test(`offer sheet ${viewport.name} ${lang}: deep radios and steppers by keyboard keep the sheet stable`, async ({ page, context, baseURL }) => {
      const c = COPY[lang];
      await open(page, context, baseURL, 'classic+offers', lang, lang === 'ar' ? 'light' : 'dark', viewport);
      const dialog = await openOffer(page);
      const initial = await sheetMetrics(dialog);
      const pageScroll = initial.documentScroll;
      expectStable(initial, 'open', pageScroll);
      expect(initial.bodyScrollHeight, 'the offer body must overflow so this test exercises deep controls').toBeGreaterThan(initial.bodyClientHeight);

      // Reach the first radio of the SINGLE slot by Tab, then walk to the LAST of twelve with the arrow keys.
      const first = await tabTo(page, describeFocus, (el) => el.type === 'radio');
      for (let press = 0; press < 11; press++) await page.keyboard.press('ArrowDown');
      expect(first.name).toMatch(/^offer-slot-/);
      const last = dialog.locator(`input[type="radio"][name="${first.name}"]`).last();
      await expect(last).toBeChecked();
      await expect(last).toBeFocused();
      const row = await expectFocusedRowVisible(page, dialog, 'last offer radio');
      expect(row.text).toContain(c.mains);
      const afterRadio = await sheetMetrics(dialog);
      expectStable(afterRadio, 'after the last radio', pageScroll);
      expect(afterRadio.panel.height, 'panel height changed').toBe(initial.panel.height);
      expect(afterRadio.bodyScrollTop, 'the body (not the panel) carried the scroll').toBeGreaterThan(0);
      // 300 + the +15 the last main costs, live in the footer button.
      await expect(dialog.getByRole('button', { name: new RegExp(c.add) })).toContainText(/315/);

      // MULTI slot: its LAST option's stepper by pointer + keyboard, three units fill the slot.
      const increase = dialog.getByRole('button', { name: INCREASE[lang](c.side), exact: true });
      await increase.scrollIntoViewIfNeeded();
      await increase.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await expect(increase).toBeDisabled();
      const afterMulti = await sheetMetrics(dialog);
      expectStable(afterMulti, 'after the last stepper', pageScroll);
      // Ready: no "still to choose" status, the CTA now submits.
      await expect(dialog.getByRole('status')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: new RegExp(c.add) })).toContainText(/315/);

      // A radio change keeps the stable box and the quote path (identities only) prices the offer: 315.
      await dialog.getByRole('button', { name: new RegExp(c.add) }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole('button', { name: c.viewOrder }).click();
      const cart = page.getByRole('dialog');
      await expect(cart.getByTestId('cart-quote-total')).toContainText(money(lang, 315), { timeout: 15_000 });
      expectStable(await sheetMetrics(cart), 'cart review', pageScroll);
    });
  }
}

test('offer sheet: a deep SINGLE radio clicked by pointer keeps the panel still (no blank band)', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL, 'classic+offers', 'en', 'dark', VIEWPORTS[1]);
  const dialog = await openOffer(page);
  const before = await sheetMetrics(dialog);
  const target = dialog.locator('label').filter({ hasText: 'Duck breast' });
  await target.scrollIntoViewIfNeeded();
  await target.click();
  const after = await sheetMetrics(dialog);
  expectStable(after, 'pointer on a deep radio', before.documentScroll);
  await expect(target.locator('input')).toBeChecked();
});

async function toCheckout(page, lang, { delivery = false } = {}) {
  const c = COPY[lang];
  // The plain product adds directly (no choices), so the order bar appears at once.
  const add = page.getByRole('button', { name: ARIA[lang].add(NAMES[lang].simple), exact: true }).first();
  await expectEventually(async () => {
    if (await page.getByRole('button', { name: c.viewOrder }).isVisible()) return true;
    await add.click({ timeout: 2000 }).catch(() => {});
    return page.getByRole('button', { name: c.viewOrder }).isVisible();
  }, 30_000);
  await page.getByRole('button', { name: c.viewOrder }).click();
  const dialog = page.getByRole('dialog');
  // With several Branches (or no Area yet) there is no quote until the Guest chooses one, so wait for the review step itself.
  await expect(dialog.getByRole('button', { name: new RegExp(`^${c.continue}`) })).toBeEnabled();
  if (delivery) {
    await dialog.getByRole('button', { name: c.delivery, exact: true }).click();
    await expect(dialog.getByRole('button', { name: c.delivery, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await dialog.getByRole('button', { name: new RegExp(`^${c.continue}`) }).click();
  await expect(dialog.getByRole('radiogroup')).toBeVisible();
  return dialog;
}

for (const viewport of VIEWPORTS) {
  for (const lang of ['en', 'ar']) {
    test(`checkout ${viewport.name} ${lang}: pickup Branch radios by keyboard keep the drawer stable`, async ({ page, context, baseURL }) => {
      await open(page, context, baseURL, 'classic+branches', lang, 'light', viewport);
      const dialog = await toCheckout(page, lang);
      const initial = await sheetMetrics(dialog);
      const pageScroll = initial.documentScroll;
      expectStable(initial, 'details step', pageScroll);

      const group = dialog.getByRole('radiogroup', { name: COPY[lang].branch });
      const radios = group.locator('input[type="radio"]');
      await expect(radios).toHaveCount(4);
      const first = await tabTo(page, describeFocus, (el) => el.type === 'radio');
      for (let press = 0; press < 6; press++) {
        if (await radios.last().evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press('ArrowDown');
      }
      expect(first.name).toBe('checkout-branch');
      await expect(radios.last()).toBeChecked();
      await expect(radios.last()).toBeFocused();
      const row = await expectFocusedRowVisible(page, dialog, 'last branch radio');
      expect(row.text).toContain(LAST_BRANCH[lang]);
      const after = await sheetMetrics(dialog);
      expectStable(after, 'after the last branch', pageScroll);
      expect(after.panel.height).toBe(initial.panel.height);
    });

    test(`checkout ${viewport.name} ${lang}: deep delivery Area radio by keyboard keeps the drawer stable and the quote authoritative`, async ({ page, context, baseURL }) => {
      await open(page, context, baseURL, 'classic+delivery', lang, 'dark', viewport);
      const dialog = await toCheckout(page, lang, { delivery: true });
      const initial = await sheetMetrics(dialog);
      const pageScroll = initial.documentScroll;
      expectStable(initial, 'delivery details step', pageScroll);

      const group = dialog.getByRole('radiogroup', { name: COPY[lang].area });
      const radios = group.locator('input[type="radio"]');
      await expect(radios).toHaveCount(9);
      const first = await tabTo(page, describeFocus, (el) => el.type === 'radio' && el.name === 'checkout-zone');
      for (let press = 0; press < 12; press++) {
        if (await radios.last().evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press('ArrowDown');
      }
      expect(first.name).toBe('checkout-zone');
      await expect(radios.last()).toBeChecked();
      await expect(radios.last()).toBeFocused();
      const row = await expectFocusedRowVisible(page, dialog, 'last delivery area');
      expect(row.text).toContain(LAST_ZONE[lang]);
      const after = await sheetMetrics(dialog);
      expectStable(after, 'after the last area', pageScroll);
      expect(after.panel.height).toBe(initial.panel.height);
      expect(after.bodyScrollTop, 'the body (not the panel) carried the scroll').toBeGreaterThan(0);
      // The payable total comes from the quote: Margherita 120 + the 50 zone fee (never computed in the browser).
      await expect(dialog.getByTestId('cart-quote-total')).toContainText(money(lang, 170), { timeout: 15_000 });
    });
  }
}

test('checkout: pointer on the deepest delivery Area keeps the panel still', async ({ page, context, baseURL }) => {
  await open(page, context, baseURL, 'classic+delivery', 'en', 'light', VIEWPORTS[1]);
  const dialog = await toCheckout(page, 'en', { delivery: true });
  const before = await sheetMetrics(dialog);
  const target = dialog.locator('label').filter({ hasText: LAST_ZONE.en });
  await target.scrollIntoViewIfNeeded();
  await target.click();
  await expect(target.locator('input')).toBeChecked();
  expectStable(await sheetMetrics(dialog), 'pointer on a deep area', before.documentScroll);
});

// The Product sheet (the original defect) under the same keyboard walk: the LAST of ten checkboxes at every size.
for (const viewport of VIEWPORTS) {
  for (const lang of ['en', 'ar']) {
    test(`product sheet ${viewport.name} ${lang}: the last add-on by keyboard keeps the sheet stable and the focused row visible`, async ({ page, context, baseURL }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const v = VIDEO[lang];
      await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view: 'CARDS', classicScrollbars: true });
      const dialog = await openSheetWithAdd(page, lang, v.cordon);
      const initial = await sheetMetrics(dialog);
      expectStable(initial, 'open', initial.documentScroll);
      await tabTo(page, describeFocus, (el) => el.type === 'checkbox');
      // Tab through the ten add-ons to the last one (a checkbox is its own tab stop).
      const last = dialog.locator('input[type="checkbox"]').last();
      for (let step = 0; step < 12; step++) {
        if (await last.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press('Tab');
      }
      await expect(last).toBeFocused();
      const row = await expectFocusedRowVisible(page, dialog, 'last add-on');
      expect(row.text).toContain(v.extras[9]);
      await page.keyboard.press('Space');
      await expect(last).toBeChecked();
      expectStable(await sheetMetrics(dialog), 'after Space on the last add-on', initial.documentScroll);
    });
  }
}
