/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: creating a product -- the CURRENT single-form "Create & Continue" flow, the redirect
 * to the persisted edit route, and partial-create recovery (translation, image and size follow-ups failing after the
 * core create succeeded) with no duplicate create (Approved UX, Flow 2 steps 5-6).
 *
 * NOTE for later phases: today a new product is sent as status ACTIVE / availability AVAILABLE with price 0.00
 * (`EMPTY_FORM`). The approved INACTIVE-first policy is Phase 6B-1/6B-4, which changes these assertions on purpose;
 * until then they pin what production does now.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

/** Writes that persist something: the image-suggestion lookup is a POST but a read. */
const persisted = (stub) => stub.writes().filter((call) => !(call.method === 'POST' && /\/food-image-suggestions$/.test(call.path)));
const productPosts = (stub) => stub.writes().filter((call) => call.method === 'POST' && /\/products$/.test(call.path));
const PNG = { name: 'dish.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') };
const langTab = (page, label) => page.getByRole('group', { name: msg('en', 'menu.content.languageLabel') }).getByRole('button', { name: new RegExp(label) });
const sizeAdd = (page) => page.getByRole('button', { name: msg('en', 'variants.add'), exact: true });
const addDraftSize = async (page, name, price) => {
  await page.locator('#variant-new-name').fill(name);
  await page.locator('#variant-new-price').fill(price);
  await sizeAdd(page).click();
};
const partialBanner = (page) => h.alerts(page).filter({ hasText: /Product created, but .* You can retry below\./ });
const createdNotice = (page) => page.getByRole('status').filter({ hasText: msg('en', 'product.createdNotice') });
const newProductId = (stub) => stub.state.products.at(-1).id;

test.describe('create a product', () => {
  test('opens with the category it came from, a default price of 0.00 and the next display order', async ({ page, context }) => {
    await h.openNew(page, context, { query: `?categoryId=${ID.catDrinks}` });
    await expect(page.getByRole('heading', { level: 1 })).toContainText(msg('en', 'product.createTitle'));
    await expect(page.locator('#product-category')).toHaveValue(ID.catDrinks);
    await expect(page.locator('#product-basePrice')).toHaveValue('0.00');
    await expect(page.getByText(msg('en', 'product.modifiersCreateFirst'))).toBeVisible();
    await expect(page.getByText(msg('en', 'suggestions.product.createFirst'))).toBeVisible();
    // An unknown category in the URL falls back to the first category instead of an empty select.
    await page.goto(`${h.NEW_PRODUCT}?categoryId=not-a-category`);
    await expect(page.locator('#product-category')).toHaveValue(ID.catBurgers);
  });

  test('creates once, lands on the persisted edit route with a created notice, and lists the product', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { query: `?categoryId=${ID.catBurgers}` });
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-description').fill('Smoked sauce');
    await page.locator('#product-basePrice').fill('135.00');
    await h.createButton(page).click();

    await expect(createdNotice(page)).toBeVisible();
    expect(productPosts(stub)).toHaveLength(1);
    const created = stub.state.products.at(-1);
    await expect(page).toHaveURL(new RegExp(`/menu/products/${created.id}\\?`));
    await expect(page).toHaveURL(/created=1/);
    expect(productPosts(stub)[0].body).toEqual({
      categoryId: ID.catBurgers, name: 'BBQ Burger', description: 'Smoked sauce',
      // Current production defaults (see the file header): replaced deliberately by Phase 6B.
      status: 'ACTIVE', availability: 'AVAILABLE', basePrice: '135.00', displayOrder: 4, allowCustomerNotes: false, featured: false,
    });
    // It is now the edit page of the saved product: its own title and values, and the add-on / size sections are live.
    await expect(page.getByRole('heading', { level: 1 })).toContainText('BBQ Burger');
    await expect(page.locator('#product-basePrice')).toHaveValue('135.00');
    await expect(page.getByText(msg('en', 'variants.empty'))).toBeVisible();
    await expect(h.saveButton(page)).toBeVisible();

    await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click();
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash', 'BBQ Burger']);
    await expect(h.row(page, 'BBQ Burger')).toContainText('135.00 EGP');
  });

  test('an invalid price is refused in the form: no product is created', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-basePrice').fill('12.345');
    await h.createButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.priceInvalid') })).toBeVisible();
    await expect(page.locator('#product-name')).toHaveValue('BBQ Burger');
    expect(stub.writes()).toHaveLength(0);
  });

  test('a discount typed at creation is validated and sent with the create', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-basePrice').fill('100.00');
    await page.locator('#product-discount-type').selectOption('FIXED_AMOUNT');
    await h.createButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.discount.error.valueRequired') })).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
    await page.locator('#product-discount-value').fill('15');
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    expect(productPosts(stub)[0].body.discount).toEqual({ enabled: true, type: 'FIXED_AMOUNT', value: '15', startsOn: null, endsOn: null });
    expect(stub.state.products.at(-1).discount).toMatchObject({ discountedPrice: '85.00' });
  });

  test('the Create button is disabled while the create is in flight: one click, one product', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    const parked = stub.hold('POST', /\/products$/);
    await page.locator('#product-name').fill('BBQ Burger');
    await h.createButton(page).click().catch(() => {});
    await expect(page.getByRole('button', { name: msg('en', 'common.saving') })).toBeDisabled();
    parked.release();
    await expect(createdNotice(page)).toBeVisible();
    expect(productPosts(stub)).toHaveLength(1);
  });

  test('sizes entered while creating are saved after the product, the first one is the default, and the price follows the cheapest', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { query: `?categoryId=${ID.catDrinks}` });
    await page.locator('#product-name').fill('Smoothie');
    await expect(page.getByText(msg('en', 'variants.draftsNote'))).toBeVisible();
    await addDraftSize(page, 'Large', '70.00');
    await addDraftSize(page, 'Small', '40.00');
    // With draft sizes the price is derived, not typed.
    await expect(page.locator('#product-basePrice')).toHaveCount(0);
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    await h.createButton(page).click();

    await expect(createdNotice(page)).toBeVisible();
    expect(productPosts(stub)[0].body.basePrice).toBe('40.00');
    const variants = stub.variants(newProductId(stub));
    expect(variants.map((variant) => [variant.name, variant.price, variant.isDefault, variant.displayOrder])).toEqual([
      ['Large', '70.00', true, 0], ['Small', '40.00', false, 1],
    ]);
    await expect(page.locator('[id^="variant-price-"]')).toHaveCount(2);
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    expect(productPosts(stub)).toHaveLength(1);
  });

  test('a second-language name typed while creating is saved as a translation of the created product', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-name').fill('BBQ Burger');
    await langTab(page, 'العربية').click();
    await page.locator('#product-create-name-ar').fill('برجر باربكيو');
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    const created = stub.state.products.at(-1);
    expect(created.translations.ar).toMatchObject({ name: 'برجر باربكيو' });
    const put = stub.writes().find((call) => call.method === 'PUT' && /\/translations\/ar$/.test(call.path));
    expect(put.path).toContain(`/products/${created.id}/translations/ar`);
    expect(productPosts(stub)).toHaveLength(1);
  });

  test('a picked image file is uploaded once the product exists', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-image-input').setInputFiles(PNG);
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    const upload = stub.writes().find((call) => call.method === 'POST' && /\/image$/.test(call.path));
    expect(upload.path).toContain(`/products/${newProductId(stub)}/image`);
    expect(stub.state.products.at(-1).primaryImageAssetPath).not.toBeNull();
  });

  test('a file that is not an image is refused before anything is sent', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-image-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(h.alerts(page).filter({ hasText: msg('en', 'menu.image.typeError') })).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
  });
});

test.describe('Smart Image Matching is preserved in the create flow', () => {
  const candidate = { imageId: 'img-1', expectedRevision: 3, assetPath: '/media/library-1.png' };

  test('with no match the user is told and can still create', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    await page.locator('#product-name').fill('Burger');
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await expect(page.getByText(msg('en', 'menu.image.noMatch'))).toBeVisible();
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    expect(persisted(stub).some((call) => /food-image-suggestions/.test(call.path))).toBe(false);
  });

  test('a chosen suggestion is only staged until the product exists, then assigned to that product with its revision', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.locator('#product-name').fill('Burger');
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await expect(page.getByText(msg('en', 'menu.image.applyOnSave'))).toBeVisible();
    // Nothing is assigned yet: choosing is not saving.
    expect(persisted(stub)).toHaveLength(0);

    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    const created = stub.state.products.at(-1);
    const assign = stub.writes().find((call) => call.method === 'PUT' && /food-image-suggestions\/PRODUCT\//.test(call.path));
    expect(assign.path).toContain(`/food-image-suggestions/PRODUCT/${created.id}`);
    expect(assign.body).toEqual({ imageId: 'img-1', expectedRevision: 3, contextKey: 'ctx-1', expectedCurrentImageAssetPath: null });
    expect(created.primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('changing the name after choosing makes the choice stale and blocks the save until it is re-confirmed', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.locator('#product-name').fill('Burger');
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await page.locator('#product-name').fill('Cheese Burger');
    await expect(page.getByText(msg('en', 'menu.image.selectionStale'))).toBeVisible();
    await h.createButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'menu.image.selectionStale') })).toBeVisible();
    expect(persisted(stub)).toHaveLength(0);
    await page.getByRole('button', { name: msg('en', 'menu.image.cancelChoice') }).click();
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    expect(persisted(stub).some((call) => /food-image-suggestions\/PRODUCT/.test(call.path))).toBe(false);
  });
});

test.describe('create failures', () => {
  test('a failed create stays on the form, keeps what was typed, creates nothing, and a retry creates exactly one', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    stub.fail('POST', /\/products$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-basePrice').fill('135.00');
    await addDraftSize(page, 'Regular', '135.00');
    await h.createButton(page).click();

    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(page).toHaveURL(/\/products\/new/);
    await expect(page.locator('#product-name')).toHaveValue('BBQ Burger');
    await expect(h.createButton(page)).toBeEnabled();
    expect(stub.state.products).toHaveLength(8);
    // Follow-ups never run for a product that was not created.
    expect(stub.writes().filter((call) => !/\/products$/.test(call.path))).toHaveLength(0);

    stub.clearRules();
    await h.createButton(page).click();
    await expect(createdNotice(page)).toBeVisible();
    expect(stub.state.products).toHaveLength(9);
    expect(stub.variants(newProductId(stub))).toHaveLength(1);
  });

  test('a category deleted meanwhile is reported on create', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    stub.state.categories.splice(0, stub.state.categories.length, ...stub.state.categories.filter((row) => row.id !== ID.catBurgers));
    await page.locator('#product-name').fill('BBQ Burger');
    await h.createButton(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.categoryGone') })).toBeVisible();
    expect(stub.state.products).toHaveLength(8);
  });
});

test.describe('partial create recovery (no duplicate create)', () => {
  test('a failed translation lands on the saved product with a banner; reload never creates again; the translation can be retried there', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    stub.fail('PUT', /\/translations\/ar$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await page.locator('#product-name').fill('BBQ Burger');
    await langTab(page, 'العربية').click();
    await page.locator('#product-create-name-ar').fill('برجر باربكيو');
    await h.createButton(page).click();

    await expect(partialBanner(page)).toContainText(/translation failed/);
    const created = stub.state.products.at(-1);
    await expect(page).toHaveURL(new RegExp(`/menu/products/${created.id}\\?.*translationError=ar`));
    expect(productPosts(stub)).toHaveLength(1);
    expect(created.translations.ar).toBeUndefined();
    await expect(createdNotice(page)).toHaveCount(0);

    // A reload of the recovery URL is a read: the banner is rebuilt from the URL and nothing is created.
    await page.reload();
    await expect(partialBanner(page)).toBeVisible();
    expect(productPosts(stub)).toHaveLength(1);
    expect(stub.state.products).toHaveLength(9);

    // Recovery on the SAME product id.
    stub.clearRules();
    await langTab(page, 'العربية').click();
    await page.locator('#product-translation-name-ar').fill('برجر باربكيو');
    await page.getByRole('button', { name: msg('en', 'menu.tr.save') }).click();
    await expect.poll(() => created.translations.ar?.name).toBe('برجر باربكيو');
    expect(productPosts(stub)).toHaveLength(1);
  });

  test('a failed image upload lands on the saved product with a banner and the image can be uploaded there', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    stub.fail('POST', /\/image$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await page.locator('#product-name').fill('BBQ Burger');
    await page.locator('#product-image-input').setInputFiles(PNG);
    await h.createButton(page).click();

    await expect(partialBanner(page)).toContainText(msg('en', 'product.failImage'));
    const created = stub.state.products.at(-1);
    await expect(page).toHaveURL(/imageError=1/);
    expect(productPosts(stub)).toHaveLength(1);
    expect(created.primaryImageAssetPath).toBeNull();

    // The file is not remembered across the redirect: the user picks it again (Approved UX: "may require re-selecting the file").
    stub.clearRules();
    await page.locator('#product-image-input').setInputFiles(PNG);
    await expect.poll(() => created.primaryImageAssetPath).not.toBeNull();
    expect(productPosts(stub)).toHaveLength(1);
  });

  test('a failed second size leaves the first saved, reports it, and the missing size is added on the saved product', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { query: `?categoryId=${ID.catDrinks}` });
    stub.fail('POST', /\/variants$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', after: 1 });
    await page.locator('#product-name').fill('Smoothie');
    await addDraftSize(page, 'Small', '40.00');
    await addDraftSize(page, 'Large', '70.00');
    await h.createButton(page).click();

    await expect(partialBanner(page)).toContainText(msg('en', 'product.failSizes'));
    const created = stub.state.products.at(-1);
    await expect(page).toHaveURL(/sizeError=1/);
    expect(productPosts(stub)).toHaveLength(1);
    expect(stub.variants(created.id).map((variant) => variant.name)).toEqual(['Small']);
    await expect(page.locator('[id^="variant-price-"]')).toHaveCount(1);

    stub.clearRules();
    await page.locator('#variant-new-name').fill('Large');
    await page.locator('#variant-new-price').fill('70.00');
    await sizeAdd(page).click();
    await expect(page.locator('[id^="variant-price-"]')).toHaveCount(2);
    expect(stub.variants(created.id).map((variant) => variant.name)).toEqual(['Small', 'Large']);
    expect(productPosts(stub)).toHaveLength(1);
    expect(created.basePrice).toBe('40.00');
  });

  test('several follow-ups failing at once are all named in one banner', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    stub.fail('PUT', /\/translations\/ar$/);
    stub.fail('POST', /\/image$/);
    stub.fail('POST', /\/variants$/);
    await page.locator('#product-name').fill('BBQ Burger');
    await langTab(page, 'العربية').click();
    await page.locator('#product-create-name-ar').fill('برجر باربكيو');
    await page.locator('#product-image-input').setInputFiles(PNG);
    await addDraftSize(page, 'Regular', '135.00');
    await h.createButton(page).click();

    const banner = partialBanner(page);
    await expect(banner).toContainText(/translation failed/);
    await expect(banner).toContainText(msg('en', 'product.failImage'));
    await expect(banner).toContainText(msg('en', 'product.failSizes'));
    expect(productPosts(stub)).toHaveLength(1);
  });
});
