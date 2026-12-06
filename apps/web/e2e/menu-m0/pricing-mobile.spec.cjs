/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/** Phase 6A-5 browser regressions against the menu-m0 stub, not Backend evidence. */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg, pid } = h;

test.afterEach(async () => { await h.stopStub(); });

const sizes = (page) => page.locator('[id^="variant-price-"]');
const fromPrice = (page) => page.locator('#product-size-price');
const inlineError = (page, id) => page.locator(`#${id}-error`);

async function assertTarget(locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
}

for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
  for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1365, height: 900 }]) {
    test.describe(`${locale} ${viewport.width}px`, () => {
      test.use({ viewport });

      test('single price, inline errors, focus and corrected save', async ({ page, context }) => {
        const stub = await h.openEditor(page, context, pid(2), { locale });
        const name = page.locator('#product-name');
        const price = page.locator('#product-basePrice');
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(price).toBeEnabled();
        await name.fill(' ');
        await price.fill('12.345');
        await h.saveButton(page).click();
        await expect(name).toBeFocused();
        await expect(name).toHaveAttribute('aria-invalid', 'true');
        await expect(name).toHaveAttribute('aria-describedby', /product-name-error/);
        await expect(inlineError(page, 'product-name')).toHaveText(msg(locale, 'menu.tr.nameRequired'));
        await expect(inlineError(page, 'product-basePrice')).toHaveText(msg(locale, 'product.priceInvalid'));
        expect(stub.writes()).toHaveLength(0);
        await name.fill('Chicken');
        await h.saveButton(page).click();
        await expect(price).toBeFocused();
        await expect(price).toHaveAttribute('aria-invalid', 'true');
        await price.fill('0'); // zero remains valid in 6A-5
        await h.saveButton(page).click();
        await expect(page.getByRole('status').filter({ hasText: msg(locale, 'product.saved') })).toBeVisible();
        expect(h.saved(pid(2))).toMatchObject({ name: 'Chicken', price: '0' });
        expect(await h.noOverflow(page)).toBe(true);
      });

      test('size pricing, edit link, immediate size write and responsive controls', async ({ page, context }) => {
        const stub = await h.openEditor(page, context, pid(7), { locale });
        await expect(fromPrice(page)).toHaveText(`${msg(locale, 'product.priceFrom')} 40.00 EGP`);
        await expect(page.locator('#product-basePrice')).toHaveCount(0);
        const link = page.getByRole('link', { name: msg(locale, 'product.editSizes') });
        await expect(link).toHaveAttribute('href', '#product-section-sizes');
        await link.click();
        await expect(sizes(page)).toHaveCount(3);
        await sizes(page).first().fill('60.00');
        await sizes(page).first().blur();
        await expect(fromPrice(page)).toContainText('55.00 EGP');
        expect(stub.variants(pid(7))[0].price).toBe('60.00');
        if (viewport.width < 1024) {
          const save = page.getByTestId('product-mobile-save');
          const nav = page.getByRole('navigation', { name: msg(locale, 'mobileNav.aria') });
          await expect(save).toBeVisible();
          const saveBox = await save.boundingBox();
          const navBox = await nav.boundingBox();
          expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(navBox.y + 1);
          await assertTarget(save.getByRole('button'));
          const pills = page.getByRole('navigation', { name: msg(locale, 'product.nav.label') }).getByRole('button');
          for (let i = 0; i < await pills.count(); i++) await assertTarget(pills.nth(i));
          for (const key of ['product.switch.active', 'product.switch.available', 'menu.badge.featured', 'variants.active']) {
            const control = page.getByRole('switch', { name: msg(locale, key) }).first();
            await control.scrollIntoViewIfNeeded();
            await assertTarget(control);
          }
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          const afterScroll = await save.boundingBox();
          expect(afterScroll.y + afterScroll.height).toBeLessThanOrEqual(navBox.y + 1);
          expect(afterScroll.y).toBeGreaterThanOrEqual(0);
          await save.getByRole('button').click();
          await expect(page.getByRole('status').filter({ hasText: msg(locale, 'product.noChanges') })).toBeVisible();
        }
        expect(await h.noOverflow(page)).toBe(true);
      });
    });
  }
}

for (const locale of ['en', 'ar']) {
  test(`${locale}: invalid default name returns from the secondary language and retains the draft`, async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { locale });
    await page.locator('#product-name').fill(' ');
    await page.getByRole('group', { name: msg(locale, 'menu.content.languageLabel') }).getByRole('button', { name: /العربية/ }).click();
    await page.locator('#product-translation-name-ar').fill('برجر');
    await h.saveButton(page).click();
    await expect(page.locator('#product-name')).toBeFocused();
    await expect(inlineError(page, 'product-name')).toHaveText(msg(locale, 'menu.tr.nameRequired'));
    expect(stub.writes()).toHaveLength(0);
    await page.getByRole('group', { name: msg(locale, 'menu.content.languageLabel') }).getByRole('button', { name: /العربية/ }).click();
    await expect(page.locator('#product-translation-name-ar')).toHaveValue('برجر');
  });

  test(`${locale}: invalid discount focuses its own field without a write`, async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { locale });
    await page.locator('#product-discount-type').selectOption('PERCENTAGE');
    await h.saveButton(page).click();
    const value = page.locator('#product-discount-value');
    await expect(value).toBeFocused();
    await expect(value).toHaveAttribute('aria-invalid', 'true');
    await expect(value).toHaveAttribute('aria-describedby', /product-discount-value-error/);
    await expect(inlineError(page, 'product-discount-value')).toHaveText(msg(locale, 'product.discount.error.valueRequired'));
    expect(stub.writes()).toHaveLength(0);
  });
}
