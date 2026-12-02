/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: Arabic RTL and English LTR smoke at 320 / 390 / 1365 px -- direction, no horizontal
 * page overflow, the primary controls on screen, long Arabic / Latin names, mixed-direction price text -- plus the
 * core flows once in Arabic. Screenshots go to the run's `screenshots/` folder (or K2_SHOT_DIR) as review evidence;
 * they are not asserted pixel-by-pixel.
 *
 * Tap-target sizes of the product LIST controls are asserted in `list-states.spec.cjs` (Phase 6A-2). Still NOT
 * asserted here: the editor's tap targets and sticky-footer density (Phase 6A-5 fixes those).
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct, ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const VIEWPORTS = [
  ['320', { width: 320, height: 640 }],
  ['390', { width: 390, height: 844 }],
  ['1365', { width: 1365, height: 900 }],
];
const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];

const LONG_LATIN = 'Slow-roasted organic free-range chicken breast with smoked paprika glaze, charred corn salsa and herbed yoghurt';
const LONG_ARABIC = 'برجر لحم بقري أنجوس مشوي على الفحم مع صوص الجبن الشيدر المدخن والبصل المكرمل وشرائح المخلل البيتي';

/** Adds one long Latin and one long Arabic name to Burgers. */
const withLongNames = (stub) => {
  stub.state.products.push(
    makeProduct({ n: 91, categoryId: ID.catBurgers, name: LONG_LATIN, description: LONG_LATIN, price: '1250.50', order: 10 }),
    makeProduct({ n: 92, categoryId: ID.catBurgers, name: LONG_ARABIC, description: LONG_ARABIC, price: '99.00', order: 11 }),
  );
};

const inViewport = async (page, locator) => {
  const box = await locator.boundingBox();
  const width = page.viewportSize().width;
  expect(box, 'element has a box').not.toBeNull();
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
};

for (const [vpName, viewport] of VIEWPORTS) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px`, () => {
      test.use({ viewport });

      test('menu workspace: direction, localized chrome, no horizontal overflow, primary controls on screen', async ({ page, context }) => {
        await h.openMenu(page, context, { locale, before: withLongNames });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.getByRole('heading', { name: msg(locale, 'menu.title') })).toBeVisible();
        await expect(h.searchBox(page, locale)).toBeVisible();
        await h.categoryButton(page, 'Burgers').click();
        await expect.poll(() => h.rowNames(page)).toContain(LONG_ARABIC);
        expect(await h.noOverflow(page)).toBe(true);

        // Every row, long names included, stays inside the viewport with its switch and edit control reachable.
        for (const name of ['Classic Burger', LONG_LATIN, LONG_ARABIC]) {
          const row = h.row(page, name).first();
          await row.scrollIntoViewIfNeeded();
          await inViewport(page, row);
          await expect(h.availabilitySwitch(page, name, locale)).toBeVisible();
          await expect(h.editLink(page, name, locale)).toBeVisible();
          await inViewport(page, h.availabilitySwitch(page, name, locale));
        }
        // Prices keep their own left-to-right run inside either direction.
        const price = h.row(page, 'Classic Burger').locator('bdi:visible').first();
        await expect(price).toHaveAttribute('dir', 'ltr');
        await expect(price).toHaveText('120.00 EGP');
        await h.shot(page, `menu-${locale}-${vpName}`, { fullPage: true });
      });

      test('product editor: direction, no horizontal overflow, header and Save on screen', async ({ page, context }) => {
        await h.openEditor(page, context, pid(2), { locale });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Spicy Chicken Burger');
        expect(await h.noOverflow(page)).toBe(true);
        await inViewport(page, h.saveButton(page));
        await inViewport(page, page.locator('#product-name'));
        await expect(page.locator('#product-basePrice')).toHaveAttribute('dir', 'ltr');
        await h.shot(page, `editor-${locale}-${vpName}`, { fullPage: true });
        // A size-priced product too: the sizes section must not push the page sideways.
        await page.goto(h.EDIT(pid(7)));
        await expect(page.locator('[id^="variant-price-"]')).toHaveCount(3);
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `editor-sizes-${locale}-${vpName}`, { fullPage: true });
      });

      test('create form: direction and no horizontal overflow, including the empty and error states', async ({ page, context }) => {
        await h.openNew(page, context, { locale });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        expect(await h.noOverflow(page)).toBe(true);
        await page.locator('#product-basePrice').fill('abc');
        await page.locator('#product-name').fill(LONG_ARABIC);
        await h.createButton(page).click();
        await expect(h.alerts(page).filter({ hasText: msg(locale, 'product.priceInvalid') })).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `create-error-${locale}-${vpName}`, { fullPage: true });
      });

      test('states: no match, empty category and load failure do not overflow', async ({ page, context }) => {
        const stub = await h.openMenu(page, context, { locale });
        await h.searchBox(page, locale).fill('zzzz-no-such');
        await expect(page.getByText(msg(locale, 'menu.products.noMatch'))).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `no-match-${locale}-${vpName}`);
        stub.fail('GET', /\/products$/);
        await h.categoryButton(page, 'Drinks').click();
        await expect(page.getByRole('button', { name: msg(locale, 'common.retry') })).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `failure-${locale}-${vpName}`);
      });
    });
  }
}

test.describe('core flows in Arabic', () => {
  test('sold-out switch, search, price edit and create work with Arabic copy end to end', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { locale: 'ar' });
    // Sold out
    await h.availabilitySwitch(page, 'Classic Burger', 'ar').click();
    await expect(h.availabilitySwitch(page, 'Classic Burger', 'ar')).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('ar', 'menu.products.state.soldOut'));
    expect(stub.writes().map((call) => call.body)).toEqual([{ availability: 'SOLD_OUT' }]);
    // Search, with the Arabic no-match copy
    await h.searchBox(page, 'ar').fill('zzzz');
    await expect(page.getByText(msg('ar', 'menu.products.noMatch'))).toBeVisible();
    await h.searchBox(page, 'ar').fill('cola');
    expect(await h.rowNames(page)).toEqual(['Cola']);
    // Edit price
    await h.editLink(page, 'Cola', 'ar').click();
    await page.locator('#product-basePrice').fill('33.50');
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('ar', 'product.saved') })).toBeVisible();
    expect(h.saved(pid(6)).price).toBe('33.50');
    // Create, with the Arabic created notice
    await page.goto(`${h.NEW_PRODUCT}?categoryId=${ID.catDrinks}`);
    await page.locator('#product-name').fill('Tea');
    await page.locator('#product-basePrice').fill('20.00');
    await h.createButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('ar', 'product.createdNotice') })).toBeVisible();
    expect(stub.writes().filter((call) => call.method === 'POST' && /\/products$/.test(call.path))).toHaveLength(1);
  });

  test('the partial-create banner is shown in Arabic', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { locale: 'ar' });
    stub.fail('POST', /\/variants$/);
    await page.locator('#product-name').fill('Tea');
    await page.locator('#variant-new-name').fill('Regular');
    await page.locator('#variant-new-price').fill('20.00');
    await page.getByRole('button', { name: msg('ar', 'variants.add'), exact: true }).click();
    await h.createButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('ar', 'product.failSizes') })).toBeVisible();
    expect(stub.writes().filter((call) => call.method === 'POST' && /\/products$/.test(call.path))).toHaveLength(1);
  });

  test('the Staff language switch does not change what is stored: names stay as the Backend returned them', async ({ page, context }) => {
    await h.openMenu(page, context, { locale: 'ar' });
    expect(await h.rowNames(page)).toContain('Classic Burger');
  });
});
