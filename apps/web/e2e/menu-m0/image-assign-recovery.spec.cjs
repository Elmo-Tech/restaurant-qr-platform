/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-8: recovery of an edit-mode Smart Image Matching assignment (`PUT /food-image-suggestions/PRODUCT/:id`).
 *
 *   - FOOD_IMAGE_CHANGED has English and Arabic wording;
 *   - a failed assignment keeps the chosen image selected (it is still unsaved work);
 *   - Save again retries ONLY the image: the fields saved the first time are never written twice;
 *   - an answer lost after the Backend committed is recognised from the image the Backend holds: success, no repeat;
 *   - the precondition of the retry is the image the Backend holds now, never an older path.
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
const save = (page) => h.saveButton(page);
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

  test('when the Backend cannot be read either, the choice is kept as uncertain, and the next Save recognises the committed image', async ({ page, context }) => {
    const stub = await stage(page, context);
    stub.afterWrite('PUT', ASSIGN, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', /\/products$/, { query: /categoryId=/ });
    await h.saveButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.uncertain') })).toBeVisible();
    await expect(cancelChoice(page)).toBeVisible();
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png'); // it did commit

    // The retry carries the old precondition and is refused by the Backend; the editor reads the truth and finishes.
    stub.clearRules();
    await h.saveButton(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(h.alerts(page)).toHaveCount(0);
    await expect(cancelChoice(page)).toHaveCount(0);
    expect(assigns(stub)).toHaveLength(2);
    expect(assigns(stub)[1].body.expectedCurrentImageAssetPath).toBeNull();
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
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
