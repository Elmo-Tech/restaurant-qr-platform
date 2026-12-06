/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid } = h;

test.use({ viewport: { width: 320, height: 640 } });
test.afterEach(async () => { await h.stopStub(); });

test('mobile failed save brings the existing error into view without losing edits', async ({ page, context }) => {
  const stub = await h.openEditor(page, context, pid(2));
  stub.fail('PATCH', /\/products\/[^/]+$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
  await page.locator('#product-name').fill('Unsaved name');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByTestId('product-mobile-save').getByRole('button').click();
  const feedback = page.locator('#product-form-feedback');
  await expect(feedback).toBeFocused();
  await expect(feedback.getByRole('alert')).toContainText('Temporarily unavailable');
  await expect(feedback).toBeInViewport();
  await expect(page.locator('#product-name')).toHaveValue('Unsaved name');
  await expect(page.getByTestId('product-save-state')).not.toBeEmpty();
});
