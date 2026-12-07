/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-8: recovery of an edit-mode Smart Image Matching assignment (`PUT /food-image-suggestions/PRODUCT/:id`).
 *
 *   - FOOD_IMAGE_CHANGED has English and Arabic wording;
 *   - a failed assignment keeps the chosen image selected (it is still unsaved work);
 *   - Save again retries ONLY the image: the fields saved the first time are never written twice;
 *   - an answer lost after the Backend committed is recognised from the image the Backend holds: success, no repeat;
 *   - the precondition of the retry is the image the Backend holds now, never an older path;
 *   - stabilization: an attempt whose outcome could not be read is remembered, and the next Save reads the Backend BEFORE
 *     it sends any assignment (applied: success, no PUT; unreadable again: kept, no write; a different image: explained,
 *     then a deliberate retry with the correct precondition) -- for the Product editor and the Category dialog.
 * The stale-response and ownership guards of the save are untouched and stay covered by `safe-save.spec.cjs`.
 * UI evidence against the stub; not Backend evidence.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const candidate = { imageId: 'img-1', expectedRevision: 3, assetPath: '/media/library-1.png' };
const ASSIGN = /food-image-suggestions\/PRODUCT\//;
const PRODUCT = /\/products\/[^/]+$/;
const assigns = (stub) => stub.writes().filter((call) => call.method === 'PUT' && ASSIGN.test(call.path));
const patches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && PRODUCT.test(call.path));
const categoryReads = (stub) => stub.reads(/\/products\?categoryId=/);

const price = (page) => page.locator('#product-basePrice');
const unsaved = (page, locale = 'en') => page.getByTestId('product-save-state').getByText(msg(locale, 'product.unsaved.header'), { exact: true });
const cancelChoice = (page, locale = 'en') => page.getByRole('button', { name: msg(locale, 'menu.image.cancelChoice') });
const feedback = (page) => page.locator('#product-image-feedback');
const savedNotice = (page, locale = 'en') => page.getByRole('status').filter({ hasText: msg(locale, 'product.saved') });

async function stage(page, context, locale = 'en') {
  const stub = await h.openEditor(page, context, pid(2), { locale, before: (s) => { s.state.foodImageCandidates = [candidate]; } });
  await page.getByRole('button', { name: msg(locale, 'menu.image.suggest'), exact: true }).click();
  await page.getByRole('button', { name: msg(locale, 'menu.image.choice', { count: 1 }) }).click();
  return stub;
}

test.describe('a failed assignment keeps the choice and retries only the image', () => {
  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    test(`${locale}: FOOD_IMAGE_CHANGED is localized, the choice stays, Save retries only the image`, async ({ page, context }) => {
      const stub = await stage(page, context, locale);
      stub.fail('PUT', ASSIGN, { status: 409, code: 'FOOD_IMAGE_CHANGED', times: 1 });
      await price(page).fill('88.00');
      await h.saveButton(page).click();

      // The fields were saved, the image was refused with its own localized text, and the choice is still there.
      await expect(feedback(page)).toContainText(msg(locale, 'error.FOOD_IMAGE_CHANGED'));
      await expect(page.getByRole('status').filter({ hasText: msg(locale, 'menu.image.savedWithoutSuggested') })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      expect(h.saved(pid(2)).price).toBe('88.00');
      expect(patches(stub)).toHaveLength(1);
      expect(stub.product(pid(2)).primaryImageAssetPath).toBeNull();
      await expect(cancelChoice(page, locale)).toBeVisible();
      await expect(unsaved(page, locale)).toBeVisible();
      await expect(price(page)).toHaveValue('88.00');
      // A definite refusal rolled back: nothing needed to be asked of the Backend.
      expect(categoryReads(stub)).toHaveLength(0);

      // Retry: one more assignment, no product write at all.
      await h.saveButton(page).click();
      await expect(savedNotice(page, locale)).toBeVisible();
      expect(assigns(stub)).toHaveLength(2);
      expect(patches(stub)).toHaveLength(1);
      expect(assigns(stub)[1].body).toEqual({ imageId: 'img-1', expectedRevision: 3, contextKey: 'ctx-1', expectedCurrentImageAssetPath: null });
      expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
      await expect(unsaved(page, locale)).toHaveCount(0);
    });
  }

  test('a failure the Backend did not commit keeps the choice and says so; the retry succeeds', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.fail('PUT', ASSIGN, { times: 1 }); // 503
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.savedWithoutSuggested') })).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(categoryReads(stub).length).toBeGreaterThan(0); // the Backend's own image path was read
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(assigns(stub)).toHaveLength(2);
    expect(patches(stub)).toHaveLength(0);
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('cancelling the kept choice makes the editor clean again', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.fail('PUT', ASSIGN, { times: 1 });
    await h.saveButton(page).click();
    await expect(cancelChoice(page)).toBeVisible();
    await cancelChoice(page).click();
    await expect(unsaved(page)).toHaveCount(0);
    expect(assigns(stub)).toHaveLength(1);
  });
});

test.describe('an answer lost after the commit is not repeated', () => {
  test('the Backend holds the chosen image: it is a success, with no retry and no error', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(h.alerts(page)).toHaveCount(0);
    await expect(cancelChoice(page)).toHaveCount(0);
    await expect(unsaved(page)).toHaveCount(0);
    expect(assigns(stub)).toHaveLength(1);
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('when the Backend cannot be read either, the choice is kept as uncertain; the next Save reads FIRST and, finding the committed image, sends nothing', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png'); // it did commit
    expect(assigns(stub)).toHaveLength(1);

    // The unresolved state is remembered: the next Save reads the Backend before it sends anything, sees the chosen
    // image already applied and finishes as a success -- the PUT is NOT repeated (it would only be refused).
    stub.clearRules();
    const readsBefore = categoryReads(stub).length;
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(h.alerts(page)).toHaveCount(0);
    await expect(cancelChoice(page)).toHaveCount(0);
    await expect(unsaved(page)).toHaveCount(0);
    expect(categoryReads(stub).length).toBeGreaterThan(readsBefore);
    expect(assigns(stub)).toHaveLength(1);
    expect(patches(stub)).toHaveLength(0);
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('when the read fails again the choice and the unresolved state are kept and nothing is written; a later Save still resolves it', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await h.saveButton(page).click(); // still unreadable
      await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
      await expect(cancelChoice(page)).toBeVisible();
      await expect(unsaved(page)).toBeVisible();
      expect(assigns(stub)).toHaveLength(1); // never a blind second assignment
    }
    stub.clearRules();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(assigns(stub)).toHaveLength(1);
    await expect(cancelChoice(page)).toHaveCount(0);
  });

  test('successful field writes are kept while the image stays unresolved; an edit made meanwhile is still saved', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await price(page).fill('88.00');
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    expect(h.saved(pid(2)).price).toBe('88.00');
    expect(patches(stub)).toHaveLength(1);

    // The fields saved the first time are not written again; a new edit is (and the unreadable image still writes nothing).
    await h.saveButton(page).click();
    expect(patches(stub)).toHaveLength(1);
    await price(page).fill('91.00');
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    expect(patches(stub)).toHaveLength(2);
    expect(h.saved(pid(2)).price).toBe('91.00');
    expect(assigns(stub)).toHaveLength(1);
    await expect(price(page)).toHaveValue('91.00');
  });

  test('an unresolved assignment that was not applied is sent after the read, with the Backend\'s precondition', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.fail('PUT', ASSIGN, { times: 1 }); // 503, nothing committed
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    stub.clearRules();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(assigns(stub)).toHaveLength(2);
    expect(assigns(stub)[1].body.expectedCurrentImageAssetPath).toBeNull();
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('a different image confirmed by the read is explained, nothing is sent, and the deliberate retry uses the correct precondition', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.fail('PUT', ASSIGN, { times: 1 });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    stub.clearRules();
    stub.moveExternally(pid(2), { primaryImageAssetPath: '/media/someone-else.png' });

    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.conflict') })).toBeVisible();
    await expect(feedback(page)).toContainText(msg('en', 'menu.image.conflict'));
    await expect(cancelChoice(page)).toBeVisible();
    expect(assigns(stub)).toHaveLength(1); // the conflict was explained, not overwritten
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/someone-else.png');

    await h.saveButton(page).click(); // deliberate retry
    await expect(savedNotice(page)).toBeVisible();
    expect(assigns(stub)).toHaveLength(2);
    expect(assigns(stub)[1].body.expectedCurrentImageAssetPath).toBe('/media/someone-else.png');
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });

  test('cancelling the choice after an unresolved attempt leaves nothing to send', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(cancelChoice(page)).toBeVisible();
    await cancelChoice(page).click();
    await expect(unsaved(page)).toHaveCount(0);
    stub.clearRules();
    await h.saveButton(page).click(); // nothing to save: no request at all
    expect(assigns(stub)).toHaveLength(1);
  });
});

test.describe('the precondition follows what the Backend holds', () => {
  test('an image changed elsewhere is carried into the retry, and the choice stays for a conscious retry', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.fail('PUT', ASSIGN, { times: 1 });
    stub.moveExternally(pid(2), { primaryImageAssetPath: '/media/someone-else.png' }); // another person set an image meanwhile
    await h.saveButton(page).click();
    await expect(cancelChoice(page)).toBeVisible();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(assigns(stub)[1].body.expectedCurrentImageAssetPath).toBe('/media/someone-else.png');
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
  });
});

/* ------------------------------------------------------------------ Category */

const CATEGORY_ASSIGN = /food-image-suggestions\/CATEGORY\//;
const categoryAssigns = (stub) => stub.writes().filter((call) => call.method === 'PUT' && CATEGORY_ASSIGN.test(call.path));
const categoryPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/categories\/[^/]+$/.test(call.path));
const categoryList = (stub) => stub.reads(/\/categories$/);
const dialog = (page) => page.getByRole('dialog');
const dialogNotice = (page, key) => dialog(page).getByText(msg('en', key), { exact: false }).first();

async function stageCategory(page, context) {
  const stub = await h.openMenu(page, context, { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
  await page.getByRole('button', { name: msg('en', 'menu.products.editAria', { name: 'Burgers' }) }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
  await dialog(page).getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
  return stub;
}
const categorySave = (page) => dialog(page).getByRole('button', { name: msg('en', 'menu.form.saveChanges'), exact: true });

test.describe('Category: an unresolved assignment is read before it is repeated', () => {
  test('a lost answer after the commit with an unreadable Backend: the next Save reads first and sends no second PUT', async ({ page, context }) => {
    const stub = await stageCategory(page, context);
    stub.afterWrite('PUT', CATEGORY_ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/categories$/);
    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.uncertain')).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(h.ID.catBurgers).toBeTruthy();
    expect(stub.category(h.ID.catBurgers).imageAssetPath).toBe('/media/library-1.png'); // it did commit
    expect(categoryAssigns(stub)).toHaveLength(1);
    expect(categoryPatches(stub)).toHaveLength(1);

    stub.clearRules();
    const readsBefore = categoryList(stub).length;
    await categorySave(page).click();
    await expect(dialog(page)).toHaveCount(0); // finished as a success
    expect(categoryList(stub).length).toBeGreaterThan(readsBefore);
    expect(categoryAssigns(stub)).toHaveLength(1);
    expect(categoryPatches(stub)).toHaveLength(1); // the saved fields were not written again
    expect(stub.category(h.ID.catBurgers).imageAssetPath).toBe('/media/library-1.png');
  });

  test('when the read fails again the choice stays and nothing is written', async ({ page, context }) => {
    const stub = await stageCategory(page, context);
    stub.afterWrite('PUT', CATEGORY_ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/categories$/);
    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.uncertain')).toBeVisible();
    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.uncertain')).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(categoryAssigns(stub)).toHaveLength(1);
    expect(categoryPatches(stub)).toHaveLength(1);
    stub.clearRules();
    await categorySave(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryAssigns(stub)).toHaveLength(1);
  });

  test('a different image confirmed by the read is explained; the deliberate retry carries the Backend\'s path', async ({ page, context }) => {
    const stub = await stageCategory(page, context);
    stub.fail('PUT', CATEGORY_ASSIGN, { times: 1 }); // 503, nothing committed
    stub.fail('GET', /\/categories$/);
    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.uncertain')).toBeVisible();
    stub.clearRules();
    stub.moveCategoryExternally(h.ID.catBurgers, { imageAssetPath: '/media/someone-else.png' });

    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.conflict')).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(categoryAssigns(stub)).toHaveLength(1);

    await categorySave(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryAssigns(stub)).toHaveLength(2);
    expect(categoryAssigns(stub)[1].body.expectedCurrentImageAssetPath).toBe('/media/someone-else.png');
    expect(stub.category(h.ID.catBurgers).imageAssetPath).toBe('/media/library-1.png');
  });

  test('an assignment that was not applied is sent after the read with the Backend\'s precondition', async ({ page, context }) => {
    const stub = await stageCategory(page, context);
    stub.fail('PUT', CATEGORY_ASSIGN, { times: 1 });
    stub.fail('GET', /\/categories$/);
    await categorySave(page).click();
    await expect(dialogNotice(page, 'menu.image.uncertain')).toBeVisible();
    stub.clearRules();
    await categorySave(page).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryAssigns(stub)).toHaveLength(2);
    expect(categoryAssigns(stub)[1].body.expectedCurrentImageAssetPath).toBeNull();
    expect(stub.category(h.ID.catBurgers).imageAssetPath).toBe('/media/library-1.png');
  });
});
