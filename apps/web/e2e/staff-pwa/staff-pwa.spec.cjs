/* eslint-disable @typescript-eslint/no-require-imports -- Playwright tests run as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const h = require('../menu-m0/helpers.cjs');
const account = '/staff/restaurants/' + h.RESTAURANT_ID + '/account';

test.afterEach(async () => { await h.stopStub(); });
const off = process.env.K2_PWA_MODE === 'off' || !process.env.K2_PWA_MODE;

test('production manifest, icons, real service worker, offline deep link and fresh reconnection', async ({ page, context, request }) => {
  test.skip(off, 'pilot-only checks');
  await h.start(context, { locale: 'en' });
  await page.goto(account);
  await expect(page.getByTestId('staff-pwa-install')).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/staff-pwa/manifest.webmanifest');
  const manifestResponse = await request.get('/staff-pwa/manifest.webmanifest');
  expect(manifestResponse.ok()).toBe(true);
  const manifest = await manifestResponse.json();
  for (const icon of manifest.icons) {
    const response = await request.get(icon.src);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('image/png');
    const png = await response.body();
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(Number(icon.sizes.split('x')[0]));
    expect(png.readUInt32BE(20)).toBe(Number(icon.sizes.split('x')[1]));
  }
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? '')).toContain('/staff-pwa-sw.js');
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe('/staff');
  await context.setOffline(true);
  await expect(page.getByTestId('staff-offline-notice')).toBeVisible();
  await page.goto(account);
  await expect(page.getByRole('heading', { name: 'Connection unavailable' })).toBeVisible();
  await expect(page.locator('#current-password')).toHaveCount(0);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByTestId('staff-pwa-install')).toBeVisible();
  await expect(page.getByTestId('staff-offline-notice')).toHaveCount(0);
});

test('expired session exits the worker scope and login does not advertise the Staff manifest', async ({ page, context }) => {
  test.skip(off, 'pilot-only checks');
  const stub = await h.start(context, { locale: 'ar' });
  await page.goto(account);
  await expect(page.getByTestId('staff-pwa-install')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  stub.state.auth.status = 401;
  await page.goto(account);
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
});

test('unsupported shortcut is rejected by current permissions and falls back to restaurant home', async ({ page, context }) => {
  await h.start(context, { permissions: ['menu.view'] });
  await page.goto('/staff?open=kitchen');
  await expect(page).toHaveURL(new RegExp('/staff/restaurants/' + h.RESTAURANT_ID + '$'));
});

test('OFF retains normal staff navigation, hides manifest and serves retirement worker at original URL', async ({ page, context, request }) => {
  test.skip(!off, 'off-only checks');
  await h.start(context, { locale: 'en' });
  await page.goto(account);
  // Next can briefly retain hidden streamed markup. Require exactly one visible field,
  // not the first arbitrary DOM match; two visible forms must still fail.
  const currentPassword = page.locator('input[id="current-password"]:visible');
  await expect(currentPassword).toHaveCount(1);
  await expect(currentPassword).toBeEditable();
  await expect(page.getByTestId('staff-pwa-install')).toHaveCount(0);
  await expect(page.getByTestId('staff-pwa-invitation')).toHaveCount(0);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  expect((await request.get('/staff-pwa/manifest.webmanifest')).status()).toBe(404);
  const worker = await request.get('/staff-pwa-sw.js');
  expect(worker.status()).toBe(200);
  expect(await worker.text()).toContain('registration.unregister()');
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});

test('install invitation is visible before Account, supports manual help and session dismissal', async ({ page, context }) => {
  test.skip(off, 'enabled mode only');
  await page.addInitScript(() => window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true));
  await h.start(context, { locale: 'en' });
  await page.goto('/staff');
  const invite = page.getByTestId('staff-pwa-invitation');
  await expect(invite).toBeVisible();
  await expect(invite).toHaveCSS('position', 'fixed');
  await page.setViewportSize({ width: 320, height: 640 });
  const box = await invite.boundingBox();
  expect(box.y).toBeGreaterThan(320);
  expect(640 - box.y - box.height).toBeGreaterThanOrEqual(80);
  expect(box.x).toBeGreaterThanOrEqual(8);
  expect(box.x + box.width).toBeLessThanOrEqual(312);
  await invite.getByRole('button', { name: 'Install app' }).click();
  await expect(invite.getByText('How to install', { exact: true })).toBeVisible();
  await invite.getByRole('button', { name: 'Not now' }).click();
  await expect(invite).toHaveCount(0);
  await page.goto(account);
  await expect(invite).toHaveCount(0);
  await expect(page.getByTestId('staff-pwa-install').getByRole('button', { name: 'Install app' })).toBeVisible();
});
