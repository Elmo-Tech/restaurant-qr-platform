/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg, pid } = h;
const sizeRead = /\/products\/[^/]+\/variants$/;
const basePrice = (page) => page.locator('#product-basePrice');
const fromPrice = (page) => page.locator('#product-size-price');
const sizes = (page) => page.locator('#product-section-sizes');

test.afterEach(async () => { await h.stopStub(); });

for (const id of [2, 7]) {
  test(`unknown size pricing stays read-only until the read succeeds (product ${id})`, async ({ page, context }) => {
    let held;
    await h.openEditor(page, context, pid(id), { before: (stub) => { held = stub.hold('GET', sizeRead); } });
    await expect(page.getByText(msg('en', 'variants.loading')).first()).toBeVisible();
    await expect(basePrice(page)).toHaveCount(0);
    await expect(fromPrice(page)).toHaveCount(0);
    held.release();
    if (id === 2) await expect(basePrice(page)).toHaveValue('95.50');
    else await expect(fromPrice(page)).toContainText('40.00 EGP');
  });

  test(`failed size read recovers without writing a price (product ${id})`, async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(id), { before: (s) => s.fail('GET', sizeRead) });
    await expect(page.getByText(msg('en', 'product.priceSizesUnavailable'))).toBeVisible();
    await expect(basePrice(page)).toHaveCount(0);
    await expect(fromPrice(page)).toHaveCount(0);
    await page.locator('#product-name').fill('Changed name');
    await h.saveButton(page).click();
    await expect.poll(() => stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path)).length).toBe(1);
    expect(stub.writes().find((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path)).body).not.toHaveProperty('basePrice');
    stub.clearRules();
    await sizes(page).getByRole('button', { name: msg('en', 'common.retry') }).click();
    if (id === 2) await expect(basePrice(page)).toHaveValue('95.50');
    else await expect(fromPrice(page)).toContainText('40.00 EGP');
  });
}

test('an edited single price cannot be sent when a later size read fails', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(2));
  await expect(basePrice(page)).toHaveValue('95.50');
  await basePrice(page).fill('99.00');
  stub.fail('POST', sizeRead);
  stub.fail('GET', sizeRead);
  await page.locator('#variant-new-name').fill('Large');
  await page.locator('#variant-new-price').fill('120');
  await page.getByRole('button', { name: msg('en', 'variants.add'), exact: true }).click();
  await expect(page.getByText(msg('en', 'product.priceSizesUnavailable'))).toBeVisible();
  await h.saveButton(page).click();
  await expect(h.alerts(page).filter({ hasText: msg('en', 'product.priceSizesUnavailable') })).toBeVisible();
  expect(stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path))).toHaveLength(0);
  stub.clearRules();
  await sizes(page).getByRole('button', { name: msg('en', 'common.retry') }).click();
  await expect(basePrice(page)).toHaveValue('99.00');
});

test('a delayed delete reload cannot overwrite a newer size write', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(7));
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  const delayed = stub.delayResponse('GET', sizeRead);
  page.on('dialog', (dialog) => void dialog.accept());
  await sizes(page).getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).first().click();
  await expect.poll(() => delayed.parked.length).toBe(1);
  const medium = page.locator('[id^="variant-price-"]').nth(1);
  await medium.fill('30.00');
  await medium.blur();
  await expect.poll(() => stub.variants(pid(7)).find((row) => row.name === 'Medium')?.price).toBe('30.00');
  delayed.release();
  await expect(fromPrice(page)).toContainText('30.00 EGP');
  await page.locator('#product-name').fill('Renamed');
  await h.saveButton(page).click();
  await expect.poll(() => stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path)).length).toBe(1);
  expect(stub.writes().find((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path)).body).not.toHaveProperty('basePrice');
});

test('failed size write and reload preserve the entered price through retry', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(7));
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  stub.fail('PATCH', /\/variants\/[^/]+$/);
  stub.fail('GET', sizeRead);
  const price = page.locator('[id^="variant-price-"]').nth(1);
  await price.fill('58.00');
  await price.blur();
  await expect(page.getByText(msg('en', 'product.priceSizesUnavailable'))).toBeVisible();
  await expect(price).toBeHidden();
  stub.clearRules();
  await sizes(page).getByRole('button', { name: msg('en', 'common.retry') }).click();
  await expect(price).toBeVisible();
  await expect(price).toHaveValue('58.00');
  expect(stub.variants(pid(7))[1].price).toBe('55.00');
});

test('a refresh updates pristine row values without writing old values on blur', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(7));
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  const reload = stub.hold('GET', sizeRead);
  page.on('dialog', (dialog) => void dialog.accept());
  await sizes(page).getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).first().click();
  await expect.poll(() => reload.parked.length).toBe(1);
  const medium = stub.variants(pid(7)).find((row) => row.name === 'Medium');
  medium.name = 'Regular';
  medium.price = '52.00';
  reload.release();
  await expect(fromPrice(page)).toContainText('52.00 EGP');
  const name = page.locator('[id^="variant-name-"]').first();
  const price = page.locator('[id^="variant-price-"]').first();
  await expect(name).toHaveValue('Regular');
  await expect(price).toHaveValue('52.00');
  await name.focus(); await name.blur();
  await price.focus(); await price.blur();
  expect(stub.writes().filter((call) => call.method === 'PATCH' && /\/variants\//.test(call.path))).toHaveLength(0);
});

test('a successful unrelated size edit does not erase a failed price draft', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(7));
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  stub.fail('PATCH', /\/variants\/[^/]+$/);
  const price = page.locator('[id^="variant-price-"]').nth(1);
  await price.fill('58.00');
  await price.blur();
  await expect(sizes(page).getByRole('alert')).toBeVisible();
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  stub.clearRules();
  const row = price.locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
  await row.getByRole('switch', { name: msg('en', 'variants.active') }).click();
  await expect(row.getByText(msg('en', 'variants.inactive'), { exact: true })).toBeVisible();
  await expect(price).toHaveValue('58.00');
  expect(stub.variants(pid(7))[1].price).toBe('55.00');
});

test('a failed read after deleting the cheapest size hides stale pricing and retries the read only', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(7));
  await expect(fromPrice(page)).toContainText('40.00 EGP');
  stub.fail('GET', sizeRead);
  page.on('dialog', (dialog) => void dialog.accept());
  await sizes(page).getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).first().click();
  await expect(page.getByText(msg('en', 'product.priceSizesUnavailable'))).toBeVisible();
  await expect(fromPrice(page)).toHaveCount(0);
  await expect(basePrice(page)).toHaveCount(0);
  stub.clearRules();
  await sizes(page).getByRole('button', { name: msg('en', 'common.retry') }).click();
  await expect(fromPrice(page)).toContainText('55.00 EGP');
  expect(stub.writes().filter((call) => call.method === 'DELETE' && /\/variants\//.test(call.path))).toHaveLength(1);
});
