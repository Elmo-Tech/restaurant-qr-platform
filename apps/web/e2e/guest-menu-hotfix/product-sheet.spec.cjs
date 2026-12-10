/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
const { test, expect } = require('@playwright/test');
const {
  ARIA, VIDEO, CURRENCY, COPY_AR_EN, openMakkboz, openSheetWithAdd, optionRow, sheetMetrics, expectEventually,
} = require('./helpers.cjs');

/**
 * The customer's video (Makkboz, Arabic): "Chicken Cordon Bleu" EGP 260 with ten add-ons and `maximumSelections = 4`.
 * Picking +25, +60, +60 and the last +80 must read EGP 485 at quantity 1, live, and the sheet must stay a bottom sheet
 * with its footer anchored. The fixture quote re-resolves every price from its own catalogue (never from the request);
 * the real Backend arithmetic is covered by the API specs listed in the PR.
 */

// Playwright launches headless Chromium with `--hide-scrollbars`, which would make every scrollbar gutter 0. A desktop
// Guest on Windows/Linux has classic, layout-taking scrollbars, so this file lets the browser draw them.
test.use({
  launchOptions: {
    ignoreDefaultArgs: ['--hide-scrollbars'],
    ...(process.env.GH_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GH_CHROMIUM_EXECUTABLE } : {}),
  },
});

const SUBTOTAL = 'product-sheet-configured-subtotal';
// +25 (Kiri), +60 (Oriental sausage), +60 (Sausage) and the LAST option of the list, +80 (Chicken): 260 + 225.
const VIDEO_PICKS = [1, 2, 3, 9];
const money = (lang, amount) => new RegExp(`^${amount}\\s*${CURRENCY[lang].replace('.', '\\.')}$`);

async function subtotal(dialog) {
  return (await dialog.getByTestId(SUBTOTAL).innerText()).replace(/\s+/g, ' ').trim();
}

async function expectSubtotal(dialog, lang, amount) {
  await expect(dialog.getByTestId(SUBTOTAL)).toHaveText(money(lang, amount));
}

/** The sheet must be one stable box: the panel never scrolls itself, the footer touches its bottom edge. */
let pageScrollAtOpen = null;
function expectAnchored(metrics, label) {
  expect(metrics.panelScrollTop, `${label}: the dialog panel itself scrolled`).toBe(0);
  // The page behind is locked: wherever the Guest was on the menu, opening and using the sheet never moves it.
  if (label === 'open') pageScrollAtOpen = metrics.documentScroll;
  expect(metrics.documentScroll, `${label}: the page behind scrolled`).toBe(pageScrollAtOpen);
  expect(Math.abs(metrics.footer.bottom - metrics.panel.bottom), `${label}: blank band below the footer`).toBeLessThanOrEqual(1);
  expect(metrics.panel.top, `${label}: sheet clipped at the top`).toBeGreaterThanOrEqual(-1);
  expect(metrics.panel.bottom, `${label}: sheet clipped at the bottom`).toBeLessThanOrEqual(metrics.viewport.height + 1);
}

for (const lang of ['ar', 'en']) {
  test(`video case ${lang}: 260 + 25 + 60 + 60 + 80 reads 485, live, and the sheet stays anchored`, async ({ page, context, baseURL }) => {
    const v = VIDEO[lang];
    await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view: 'CARDS' });
    const dialog = await openSheetWithAdd(page, lang, v.cordon);
    await expectSubtotal(dialog, lang, 260);
    const before = await sheetMetrics(dialog);
    expectAnchored(before, 'open');

    const running = [285, 345, 405, 485];
    const order = [1, 2, 3, 9];
    for (const [step, index] of order.entries()) {
      await optionRow(dialog, v.extras[index]).click();
      await expectSubtotal(dialog, lang, running[step]);
      const now = await sheetMetrics(dialog);
      expectAnchored(now, `after picking ${v.extras[index]}`);
      expect(now.panel.height, 'sheet height changed after a selection').toBe(before.panel.height);
      expect(now.footer.height, 'footer height changed after a selection').toBe(before.footer.height);
    }
    // Selection limit reached: exactly four checked, every other add-on disabled, nothing else changed.
    const checked = dialog.locator('input[type="checkbox"]:checked');
    await expect(checked).toHaveCount(4);
    await expect(dialog.locator('input[type="checkbox"]:disabled')).toHaveCount(6);
    expect(await subtotal(dialog)).toMatch(money(lang, 485));

    // Deselecting frees the others and lowers the subtotal at once.
    await optionRow(dialog, v.extras[9]).click();
    await expectSubtotal(dialog, lang, 405);
    await expect(dialog.locator('input[type="checkbox"]:disabled')).toHaveCount(0);
    expectAnchored(await sheetMetrics(dialog), 'after deselecting');
    await optionRow(dialog, v.extras[9]).click();
    await expectSubtotal(dialog, lang, 485);

    // Quantity multiplies the configured unit price exactly.
    const more = dialog.getByRole('button', { name: ARIA[lang].more(v.cordon), exact: true });
    await more.click();
    await expectSubtotal(dialog, lang, 970);
    await more.click();
    await expectSubtotal(dialog, lang, 1455);
    const less = dialog.getByRole('button', { name: ARIA[lang].less(v.cordon), exact: true });
    await less.click();
    await less.click();
    await expectSubtotal(dialog, lang, 485);
    // The caption says what the number is, and it is not the payable quote.
    await expect(dialog.getByTestId('product-sheet-subtotal-note')).toBeVisible();
    await expect(dialog.getByTestId('cart-quote-total')).toHaveCount(0);
    expectAnchored(await sheetMetrics(dialog), 'after quantity changes');
  });
}

test('video case: selecting the last option never scrolls the dialog panel (pointer and keyboard)', async ({ page, context, baseURL }) => {
  const v = VIDEO.ar;
  await openMakkboz(page, context, baseURL, { lang: 'ar', appearance: 'light', view: 'CARDS' });
  const dialog = await openSheetWithAdd(page, 'ar', v.cordon);
  expectAnchored(await sheetMetrics(dialog), 'open');
  // Pointer: the last option sits far below the fold of a 95dvh / 560px sheet.
  await optionRow(dialog, v.extras[9]).scrollIntoViewIfNeeded();
  await optionRow(dialog, v.extras[9]).click();
  const afterClick = await sheetMetrics(dialog);
  expectAnchored(afterClick, 'last option by pointer');
  await optionRow(dialog, v.extras[9]).click();
  // Keyboard: focus the last checkbox and toggle it with Space.
  const last = optionRow(dialog, v.extras[9]).locator('input');
  await last.focus();
  await page.keyboard.press('Space');
  await expect(last).toBeChecked();
  expectAnchored(await sheetMetrics(dialog), 'last option by keyboard');
  // The focused option stays visible inside the body (keyboard users are not left looking at nothing).
  const metrics = await sheetMetrics(dialog);
  const row = await optionRow(dialog, v.extras[9]).boundingBox();
  expect(row.y).toBeGreaterThanOrEqual(metrics.body.top - 1);
  expect(row.y + row.height).toBeLessThanOrEqual(metrics.body.bottom + 1);
});

const VIEWPORTS = [
  { name: 'phone 390', width: 390, height: 844 },
  { name: 'phone 320', width: 320, height: 568 },
  { name: 'desktop 1280', width: 1280, height: 800 },
  { name: 'video 1894', width: 1894, height: 918 },
];
for (const viewport of VIEWPORTS) {
  for (const lang of ['ar', 'en']) {
    for (const appearance of ['light', 'dark']) {
      test(`layout ${viewport.name} ${lang} ${appearance}, classic scrollbars: final option and limit keep the footer anchored`, async ({ page, context, baseURL }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const v = VIDEO[lang];
        await openMakkboz(page, context, baseURL, { lang, appearance, view: 'CARDS', classicScrollbars: true });
        const dialog = await openSheetWithAdd(page, lang, v.cordon);
        const initial = await sheetMetrics(dialog);
        expect(initial.bodyGutter, 'classic scrollbar gutter').toBeGreaterThanOrEqual(10);
        expectAnchored(initial, 'open');
        // Selecting must not move the rows below the group heading: the heading text ("Up to 4 · 1 selected") grows.
        const firstRow = optionRow(dialog, v.extras[0]);
        // Position inside the scrolling content (independent of how far Playwright scrolled to reach the row).
        const contentTop = () => firstRow.evaluate((row) => {
          const body = row.closest('div.overflow-y-auto');
          return row.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
        });
        const rowTopBefore = await contentTop();
        await optionRow(dialog, v.extras[1]).click();
        expect(Math.abs((await contentTop()) - rowTopBefore), 'rows jumped when the first add-on was selected').toBeLessThanOrEqual(1);
        await optionRow(dialog, v.extras[1]).click();
        await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(0);
        for (const index of VIDEO_PICKS) {
          await optionRow(dialog, v.extras[index]).scrollIntoViewIfNeeded();
          await optionRow(dialog, v.extras[index]).click();
          const now = await sheetMetrics(dialog);
          expectAnchored(now, `${viewport.name} after ${v.extras[index]}`);
          expect(now.panel.height).toBe(initial.panel.height);
          expect(now.bodyGutter).toBe(initial.bodyGutter);
        }
        await expectSubtotal(dialog, lang, 485);
        // The footer controls stay inside the viewport and reachable.
        const cta = dialog.getByRole('button', { name: lang === 'ar' ? /أضف إلى طلبي/ : /Add to order/ });
        await expect(cta).toBeInViewport();
        await expect(dialog.getByRole('button', { name: ARIA[lang].more(v.cordon), exact: true })).toBeInViewport();
      });
    }
  }
}

test('size-specific add-ons: price follows the chosen size, hidden add-ons vanish, quantity multiplies', async ({ page, context, baseURL }) => {
  const lang = 'en';
  const v = VIDEO[lang];
  await openMakkboz(page, context, baseURL, { lang, appearance: 'dark', view: 'LIST' });
  const dialog = await openSheetWithAdd(page, lang, v.sized);
  expectAnchored(await sheetMetrics(dialog), 'open');
  // The default size is Medium (EGP 260). Extra cheese is +20 there.
  await expectSubtotal(dialog, lang, 260);
  await optionRow(dialog, 'Extra cheese').click();
  await expectSubtotal(dialog, lang, 280);
  await optionRow(dialog, 'Mushrooms').click();
  await expectSubtotal(dialog, lang, 310);
  // Small: EGP 200; cheese is +10 there and mushrooms are not offered, so they leave the sheet and the subtotal.
  await dialog.getByRole('radio', { name: /Small/ }).check({ force: true });
  await expectSubtotal(dialog, lang, 210);
  await expect(optionRow(dialog, 'Mushrooms')).toHaveCount(0);
  // Large: EGP 320; cheese is +40 and mushrooms come back (as a new choice, not silently re-selected).
  await dialog.getByRole('radio', { name: /Large/ }).check({ force: true });
  await expectSubtotal(dialog, lang, 360);
  await optionRow(dialog, 'Mushrooms').click();
  await expectSubtotal(dialog, lang, 390);
  const more = dialog.getByRole('button', { name: ARIA[lang].more(v.sized), exact: true });
  await more.click();
  await more.click();
  await expectSubtotal(dialog, lang, 1170);
  expectAnchored(await sheetMetrics(dialog), 'sized product');
});

test('promotion-aware: the configured subtotal is the list price; the cart quote is the payable total and sends identities only', async ({ page, context, baseURL }) => {
  const lang = 'en';
  const v = VIDEO[lang];
  const quoteBodies = [];
  await page.route('**/public/qr/*/quote', (route) => { quoteBodies.push(route.request().postDataJSON()); return route.continue(); });
  await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view: 'CARDS', flags: ['video', 'promo'] });
  const dialog = await openSheetWithAdd(page, lang, v.cordon);
  // The header shows the promotion preview (234); the configured subtotal stays on the list price + add-ons.
  await expect(dialog.getByRole('heading', { name: v.cordon })).toBeVisible();
  for (const index of VIDEO_PICKS) await optionRow(dialog, v.extras[index]).click();
  await expectSubtotal(dialog, lang, 485);
  await expect(dialog.getByTestId('product-sheet-subtotal-note')).toContainText(/promotions/i);
  await dialog.getByRole('button', { name: /Add to order/ }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: /^Cart \(1\)$/ }).click();
  const cart = page.getByRole('dialog');
  const total = cart.getByTestId('cart-quote-total');
  // 485 - the fixture's 10% of the base price only (26) = 459: the authoritative number differs from the subtotal.
  await expect(total).toContainText('459');
  await expect(cart.getByTestId('cart-quote-status')).toHaveAttribute('data-state', 'ready');
  expect(quoteBodies.length).toBeGreaterThan(0);
  for (const body of quoteBodies) {
    for (const line of body.items) {
      expect(Object.keys(line).sort()).toEqual(['modifierOptionIds', 'productId', 'quantity']);
      expect(line.modifierOptionIds).toHaveLength(4);
    }
  }
});

test('editing a cart line reopens the sheet with its choices, the Update button and the same subtotal', async ({ page, context, baseURL }) => {
  const lang = 'en';
  const v = VIDEO[lang];
  await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view: 'CARDS' });
  const dialog = await openSheetWithAdd(page, lang, v.cordon);
  for (const index of VIDEO_PICKS) await optionRow(dialog, v.extras[index]).click();
  await dialog.getByRole('button', { name: ARIA[lang].more(v.cordon), exact: true }).click();
  await expectSubtotal(dialog, lang, 970);
  await dialog.getByRole('button', { name: /Add to order/ }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: /^Cart \(2\)$/ }).click();
  const cart = page.getByRole('dialog');
  await cart.getByRole('button', { name: COPY_AR_EN[lang].edit(v.cordon) }).first().click();
  // The product sheet opens on top of the cart.
  const sheet = page.getByRole('dialog').filter({ has: page.getByTestId(SUBTOTAL) });
  await expectSubtotal(sheet, lang, 970);
  expectAnchored(await sheetMetrics(sheet), 'open');
  await expect(sheet.locator('input[type="checkbox"]:checked')).toHaveCount(4);
  await expect(sheet.getByRole('button', { name: COPY_AR_EN[lang].updateOrder })).toBeVisible();
  expectAnchored(await sheetMetrics(sheet), 'edit');
  // Escape closes only the top dialog and returns focus to the control that opened it.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('focus returns to the opening control and Tab stays inside the sheet', async ({ page, context, baseURL }) => {
  const lang = 'en';
  const v = VIDEO[lang];
  await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view: 'CARDS' });
  const add = page.getByRole('button', { name: ARIA[lang].add(v.cordon), exact: true }).first();
  await expectEventually(async () => { await add.focus(); return add.evaluate((el) => el === document.activeElement); });
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expectAnchored(await sheetMetrics(dialog), 'open');
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((panel) => panel.contains(document.activeElement))).toBe(true);
  }
  expectAnchored(await sheetMetrics(dialog), 'after tabbing');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
});
