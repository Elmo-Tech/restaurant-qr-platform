/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: editing an existing product -- single price, size (variant) pricing, status,
 * availability, discount, category, validation and failure / recovery -- through the real Product editor against the
 * stub API. It asserts what the UI persists and shows; it deliberately does NOT pin the full PATCH payload shape
 * (Phase 6A-1 narrows it to changed fields on purpose).
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const productPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path));
const availabilityPatches = (stub) => stub.writes().filter((call) => /\/availability$/.test(call.path));
const toggle = (page, key) => page.getByRole('switch', { name: msg('en', key) });
const price = (page) => page.locator('#product-basePrice');
const sizePrices = (page) => page.locator('[id^="variant-price-"]');
const savedNotice = (page) => page.getByRole('status').filter({ hasText: msg('en', 'product.saved') });

test.describe('single-price product', () => {
  test('changing the price saves the exact decimal string and the list shows it', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await expect(price(page)).toHaveValue('95.50');
    await expect(price(page)).toBeEnabled();
    // A product without sizes says so and keeps one editable price.
    await expect(page.getByText(msg('en', 'variants.empty'))).toBeVisible();

    await price(page).fill('99.90');
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();

    expect(productPatches(stub)).toHaveLength(1);
    expect(productPatches(stub)[0].body.basePrice).toBe('99.90');
    expect(h.saved(pid(2)).price).toBe('99.90');
    await expect(price(page)).toHaveValue('99.90');

    await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click();
    await expect(h.row(page, 'Spicy Chicken Burger')).toContainText('99.90 EGP');
  });

  test('an invalid price is refused in the form: nothing is sent and what was typed is kept', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    for (const bad of ['abc', '12.345', '-5', '']) {
      await price(page).fill(bad);
      await h.saveButton(page).click();
      await expect(h.alerts(page).filter({ hasText: msg('en', 'product.priceInvalid') })).toBeVisible();
      await expect(price(page)).toHaveValue(bad);
    }
    expect(productPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2)).price).toBe('95.50');
  });

  test('name and description are saved to the default-language translation and the title follows', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await page.locator('#product-name').fill('Nashville Chicken Burger');
    await page.locator('#product-description').fill('Hot chicken, pickles');
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(h.saved(pid(2))).toMatchObject({ name: 'Nashville Chicken Burger', description: 'Hot chicken, pickles' });
    expect(productPatches(stub)[0].body).toMatchObject({ name: 'Nashville Chicken Burger', description: 'Hot chicken, pickles' });
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Nashville Chicken Burger');
  });

  test('an empty name is not saved', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await page.locator('#product-name').fill('   ');
    await h.saveButton(page).click();
    // Either the browser blocks the submit (required) or the form refuses it; either way nothing is sent.
    await expect.poll(() => productPatches(stub).length).toBe(0);
    expect(h.saved(pid(2)).name).toBe('Spicy Chicken Burger');
  });

  test('moving a product to another category saves the new category', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await page.locator('#product-category').selectOption(ID.catDrinks);
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)[0].body.categoryId).toBe(ID.catDrinks);
    expect(h.saved(pid(2)).categoryId).toBe(ID.catDrinks);
  });

  test('the category choices are grouped by menu', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    const groups = await page.locator('#product-category optgroup').evaluateAll((els) => els.map((el) => ({ label: el.label, options: [...el.querySelectorAll('option')].map((o) => o.textContent) })));
    expect(groups).toEqual([{ label: 'Main Menu', options: ['Burgers', 'Drinks'] }, { label: 'Brunch Menu', options: ['Brunch Plates'] }]);
  });
});

test.describe('status and availability in the editor', () => {
  test('hiding a product saves status only, and does not touch availability', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await expect(toggle(page, 'product.switch.active')).toHaveAttribute('aria-checked', 'true');
    await toggle(page, 'product.switch.active').click();
    await expect(page.getByText(msg('en', 'product.inactiveHint'))).toBeVisible();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)[0].body.status).toBe('INACTIVE');
    expect(availabilityPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2))).toMatchObject({ status: 'INACTIVE', availability: 'AVAILABLE' });
  });

  test('selling out in the editor goes through the dedicated availability endpoint', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await toggle(page, 'product.switch.available').click();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(availabilityPatches(stub).map((call) => call.body)).toEqual([{ availability: 'SOLD_OUT' }]);
    // 6A-1: nothing but availability changed, so no generic write at all (this used to assert that the generic write
    // merely did not carry availability).
    expect(productPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2))).toMatchObject({ status: 'ACTIVE', availability: 'SOLD_OUT' });
  });

  test('an availability failure after a good save is reported without hiding that the rest was saved', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/availability$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await price(page).fill('101.00');
    await toggle(page, 'product.switch.available').click();
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: 'Product saved, but updating availability failed' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    expect(h.saved(pid(2))).toMatchObject({ price: '101.00', availability: 'AVAILABLE' });
  });

  test('the editor shows a sold-out and a hidden product as such', async ({ page, context }) => {
    await h.openEditor(page, context, pid(4));
    await expect(toggle(page, 'product.switch.available')).toHaveAttribute('aria-checked', 'false');
    await expect(toggle(page, 'product.switch.active')).toHaveAttribute('aria-checked', 'true');
    await page.goto(h.EDIT(pid(3)));
    await expect(toggle(page, 'product.switch.active')).toHaveAttribute('aria-checked', 'false');
    await expect(toggle(page, 'product.switch.available')).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('save failure and recovery', () => {
  test('a failed save keeps the form, explains why, saves nothing, and a retry succeeds', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/products\/[^/]+$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await price(page).fill('88.00');
    await page.locator('#product-name').fill('Renamed Burger');
    await h.saveButton(page).click();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(price(page)).toHaveValue('88.00');
    await expect(page.locator('#product-name')).toHaveValue('Renamed Burger');
    await expect(h.saveButton(page)).toBeEnabled();
    expect(h.saved(pid(2))).toMatchObject({ price: '95.50', name: 'Spicy Chicken Burger' });

    stub.clearRules();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(h.alerts(page)).toHaveCount(0);
    expect(h.saved(pid(2))).toMatchObject({ price: '88.00', name: 'Renamed Burger' });
  });

  test('the Save button is disabled while a save is in flight, so a double click cannot save twice', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    const parked = stub.hold('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('77.00');
    await h.saveButton(page).click();
    await expect(page.getByRole('button', { name: msg('en', 'common.saving') })).toBeDisabled();
    parked.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)).toHaveLength(1);
  });

  test('a product deleted while editing is reported on save', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.state.products.splice(stub.state.products.findIndex((row) => row.id === pid(2)), 1);
    await price(page).fill('88.00');
    await h.saveButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.gone') })).toBeVisible();
  });

  test('a category deleted while editing is reported on save', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/products\/[^/]+$/, { status: 404, code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
    await price(page).fill('88.00'); // 6A-1: a Save with nothing changed no longer sends a request
    await h.saveButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.categoryGone') })).toBeVisible();
  });

  test('a permission refusal on save is shown in the Staff language', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/products\/[^/]+$/, { status: 403, code: 'PERMISSION_DENIED', message: 'You do not have permission to perform this action.' });
    await price(page).fill('88.00'); // 6A-1: a Save with nothing changed no longer sends a request
    await h.saveButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.PERMISSION_DENIED') })).toBeVisible();
  });

  test('a lost connection on load shows the network message with Retry, and Retry loads the product', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { wait: false, before: (s) => s.fail('GET', /\/products$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' }) });
    // (A persistent rule: Next's dev server runs the load effect twice, so a one-shot failure would be eaten by the discarded first load.)
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    stub.clearRules();
    await page.getByRole('button', { name: msg('en', 'common.retry') }).click();
    await expect(page.locator('#product-name')).toHaveValue('Spicy Chicken Burger');
  });
});

test.describe('discount', () => {
  test('a percentage discount is validated, previewed and saved', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(1));
    await page.locator('#product-discount-type').selectOption('PERCENTAGE');
    // No value yet: refused in the form.
    await h.saveButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.discount.error.valueRequired') })).toBeVisible();
    expect(productPatches(stub)).toHaveLength(0);

    await page.locator('#product-discount-value').fill('25');
    await expect(page.getByText(msg('en', 'product.discount.previewTitle'))).toBeVisible();
    await expect(page.locator('bdi').filter({ hasText: '90.00 EGP' }).first()).toBeVisible();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)[0].body.discount).toEqual({ enabled: true, type: 'PERCENTAGE', value: '25', startsOn: null, endsOn: null });
    expect(h.saved(pid(1)).discount).toMatchObject({ type: 'PERCENTAGE', state: 'ACTIVE', discountedPrice: '90.00' });
  });

  test('removing a discount sends an explicit null', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(6));
    await expect(page.locator('#product-discount-type')).toHaveValue('PERCENTAGE');
    await expect(page.locator('#product-discount-value')).toHaveValue('10.00');
    await page.locator('#product-discount-type').selectOption('NONE');
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)[0].body.discount).toBeNull();
    expect(h.saved(pid(6)).discount).toBeNull();
  });
});

test.describe('size-priced product', () => {
  test('the product price is the cheapest size: the price field is read-only and says why, sizes are listed', async ({ page, context }) => {
    await h.openEditor(page, context, pid(7));
    await expect(price(page)).toHaveCount(0);
    await expect(page.locator('#product-size-price')).toHaveText(`${msg('en', 'product.priceFrom')} 40.00 EGP`);
    await expect(page.getByRole('link', { name: msg('en', 'product.editSizes') })).toHaveAttribute('href', '#product-section-sizes');
    await expect(sizePrices(page)).toHaveCount(3);
    expect(await sizePrices(page).evaluateAll((els) => els.map((el) => el.value))).toEqual(['40.00', '55.00', '70.00']);
    await expect(page.getByText(msg('en', 'variants.hasDefaultNote'))).toBeVisible();
  });

  test('editing one size price saves that size only, as an exact decimal string', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    await sizePrices(page).nth(2).fill('75.50');
    await sizePrices(page).nth(2).blur();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'variants.saved') })).toBeVisible();
    const patch = stub.writes().find((call) => call.method === 'PATCH' && /\/variants\//.test(call.path));
    expect(patch.body).toEqual({ price: '75.50' });
    expect(stub.variants(pid(7)).map((variant) => variant.price)).toEqual(['40.00', '55.00', '75.50']);
    // The cheapest size is unchanged, so is the product price.
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    expect(h.saved(pid(7)).price).toBe('40.00');
  });

  test('the product price follows the cheapest size, in the form and in what is saved', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    await sizePrices(page).nth(0).fill('60.00');
    await sizePrices(page).nth(0).blur();
    // Medium (55.00) is now the cheapest.
    await expect(page.locator('#product-size-price')).toContainText('55.00 EGP');
    expect(h.saved(pid(7)).price).toBe('55.00');
    // 6A-1: the Backend already stored the derived price when the size was written, so it is not an unsaved edit and a
    // Save never re-sends it (this used to assert that the Save re-sent basePrice 55.00).
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'product.noChanges') })).toBeVisible();
    expect(productPatches(stub)).toHaveLength(0);
    await page.getByRole('switch', { name: msg('en', 'menu.badge.featured') }).click();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(productPatches(stub)).toHaveLength(1);
    expect(productPatches(stub)[0].body).toEqual({ featured: true });
    expect(h.saved(pid(7)).price).toBe('55.00');
  });

  test('an invalid size price is refused locally and nothing is sent', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    await sizePrices(page).nth(1).fill('abc');
    await sizePrices(page).nth(1).blur();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'variants.priceInvalid') })).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
    expect(stub.variants(pid(7))[1].price).toBe('55.00');
  });

  test('a new size is created with its price; its sibling order and default are preserved', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    await page.locator('#variant-new-name').fill('Jumbo');
    await page.locator('#variant-new-price').fill('90');
    await page.getByRole('button', { name: msg('en', 'variants.add'), exact: true }).click();
    await expect(sizePrices(page)).toHaveCount(4);
    const post = stub.writes().find((call) => call.method === 'POST' && /\/variants$/.test(call.path));
    expect(post.body).toMatchObject({ name: 'Jumbo', price: '90', status: 'ACTIVE', isDefault: false, displayOrder: 3 });
    expect(stub.variants(pid(7)).filter((variant) => variant.isDefault).map((variant) => variant.name)).toEqual(['Small']);
  });

  test('a size without a name or with a bad price is refused locally', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    const add = page.getByRole('button', { name: msg('en', 'variants.add'), exact: true });
    await add.click();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'variants.nameRequired') })).toBeVisible();
    await page.locator('#variant-new-name').fill('Jumbo');
    await page.locator('#variant-new-price').fill('9,5');
    await add.click();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'variants.priceInvalid') })).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
  });

  test('a failed size write shows the error and reloads the saved sizes', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    stub.fail('POST', /\/variants$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await page.locator('#variant-new-name').fill('Jumbo');
    await page.locator('#variant-new-price').fill('90');
    await page.getByRole('button', { name: msg('en', 'variants.add'), exact: true }).click();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(sizePrices(page)).toHaveCount(3);
    expect(stub.variants(pid(7))).toHaveLength(3);
  });

  test('hiding a size keeps it in the list and moves the product price to the cheapest visible size', async ({ page, context }) => {
    await h.openEditor(page, context, pid(7));
    const small = page.locator('[id^="variant-price-"]').first().locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    await small.getByRole('switch', { name: msg('en', 'variants.active') }).click();
    await expect(small.getByText(msg('en', 'variants.inactive'), { exact: true })).toBeVisible();
    await expect(sizePrices(page)).toHaveCount(3);
    await expect(page.locator('#product-size-price')).toContainText('55.00 EGP');
  });

  test('deleting a size asks first, and cancelling deletes nothing', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    let asked = 0;
    page.on('dialog', (dialog) => { asked += 1; void (asked === 1 ? dialog.dismiss() : dialog.accept()); });
    const large = page.locator('[id^="variant-price-"]').nth(2).locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
    await large.getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).click();
    await expect.poll(() => asked).toBe(1);
    expect(stub.variants(pid(7))).toHaveLength(3);
    await large.getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).click();
    await expect(sizePrices(page)).toHaveCount(2);
    expect(stub.variants(pid(7)).map((variant) => variant.name)).toEqual(['Small', 'Medium']);
  });
});
