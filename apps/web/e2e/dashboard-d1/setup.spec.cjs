/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { open } = require('./fixture.cjs');
let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });
const access = ['orders.view', 'restaurant.view'];

test('eligible setup read failure is visible and Retry restores the guide', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access, fail: ['setup'] });
  const failure = page.getByRole('alert').filter({ hasText: 'We could not verify your current setup state.' });
  await expect(failure).toBeVisible();
  await expect(page.locator('section[aria-labelledby="ops-recent-title"] a[href*="order=order-ready-3"]')).toBeVisible();
  fixture.state.failures.delete('setup');
  await failure.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Get your restaurant ready' })).toBeVisible();
  await expect(failure).toHaveCount(0);
});

test('denied setup mutation remains disabled after a successful read', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access: ['orders.view', 'restaurant.view', 'restaurant.manage'] });
  const hide = page.getByRole('button', { name: 'Hide guide' });
  await expect(hide).toBeEnabled();
  await hide.click();
  const denied = page.getByRole('alert').filter({ hasText: 'You do not have permission to do this.' });
  await expect(denied).toBeVisible();
  const before = fixture.state.calls.filter(call => call.source === 'setup').length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => fixture.state.calls.filter(call => call.source === 'setup' && call.finished).length).toBeGreaterThan(before);
  await expect(denied).toBeVisible();
  if (await hide.count()) await expect(hide).toBeDisabled();
  expect(fixture.state.calls.filter(call => call.source === 'setup-visibility')).toHaveLength(1);
});

test('setup refresh failure hides the stale guide and offers recovery', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access });
  const guide = page.getByRole('region', { name: 'Get your restaurant ready' });
  await expect(guide).toBeVisible();
  fixture.state.failures.add('setup');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const stale = page.getByRole('alert').filter({ hasText: 'Restaurant setup may be out of date. Last successful update:' });
  await expect(stale).toBeVisible();
  await expect(guide).toHaveCount(0);
  fixture.state.failures.delete('setup');
  await stale.getByRole('button', { name: 'Try again' }).click();
  await expect(guide).toBeVisible();
});
