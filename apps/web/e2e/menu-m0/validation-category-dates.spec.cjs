/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/** Category and discount-date validation through the real editor against the menu-m0 stub. */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg, pid } = h;

test.afterEach(async () => { await h.stopStub(); });

for (const locale of ['en', 'ar']) {
  test(`${locale}: missing category is inline, focusable and never submitted`, async ({ page, context }) => {
    const stub = await h.openNew(page, context, {
      locale,
      before: (api) => { api.state.categories = []; api.state.products = []; },
    });
    const name = page.locator('#product-name');
    const category = page.locator('#product-category');
    await expect(category).toHaveValue('');
    // Both errors are rendered, but focus follows their visual order.
    await h.createButton(page).click();
    await expect(name).toBeFocused();
    await expect(page.locator('#product-category-error')).toHaveText(msg(locale, 'product.categoryRequired'));
    await expect(category).toHaveAttribute('aria-invalid', 'true');
    await expect(category).toHaveAttribute('aria-describedby', /product-category-error/);
    expect(stub.writes()).toHaveLength(0);
    await name.fill('Tea');
    await h.createButton(page).click();
    await expect(category).toBeFocused();
    await expect(page.locator('#product-category-error')).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
  });

  test(`${locale}: reversed discount dates focus the end date; correction saves once`, async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { locale });
    const start = page.locator('#product-discount-starts');
    const end = page.locator('#product-discount-ends');
    await page.locator('#product-discount-type').selectOption('PERCENTAGE');
    await page.locator('#product-discount-value').fill('10');
    await start.fill('2027-02-12');
    await end.fill('2027-02-11');
    await h.saveButton(page).click();
    await expect(end).toBeFocused();
    await expect(end).toHaveAttribute('aria-invalid', 'true');
    await expect(end).toHaveAttribute('aria-describedby', /product-discount-ends-error/);
    await expect(page.locator('#product-discount-ends-error')).toHaveText(msg(locale, 'product.discount.error.datesOrder'));
    expect(stub.writes()).toHaveLength(0);
    // The end day is inclusive, so the same start and end date is allowed.
    await end.fill('2027-02-12');
    await expect(page.locator('#product-discount-ends-error')).toHaveCount(0);
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg(locale, 'product.saved') })).toBeVisible();
    const patches = stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path));
    expect(patches).toHaveLength(1);
    expect(patches[0].body.discount).toMatchObject({ type: 'PERCENTAGE', value: '10', startsOn: '2027-02-12', endsOn: '2027-02-12' });
  });
}
