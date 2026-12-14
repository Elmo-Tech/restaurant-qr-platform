/* eslint-disable @typescript-eslint/no-require-imports -- isolated Playwright fixture. */
const { test, expect } = require('@playwright/test');

test.skip(process.env.GH_PWA_TEST !== '1', 'dedicated tenant-host rollout fixture');
const tenant = slug => {
  const origin = new URL(process.env.GH_WEB_ORIGIN);
  origin.hostname = slug + '.localhost';
  return origin.href;
};

for (const slug of ['classic', 'makkboz', 'verde', 'sherbiny', 'meatlovers']) {
  test('all rollout: visible install entry on ' + slug, async ({ page }) => {
    await page.goto(tenant(slug) + '?lang=en');
    const invitation = page.getByTestId('guest-pwa-invitation');
    await expect(invitation).toBeVisible();
    const box = await invitation.boundingBox();
    expect(box.y).toBeLessThan(250);
    await expect(invitation.getByRole('button', { name: 'Install restaurant app' })).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/guest-pwa/manifest.webmanifest');
    const manifest = await page.evaluate(async () => {
      const res = await fetch('/guest-pwa/manifest.webmanifest');
      return { status: res.status, data: await res.json() };
    });
    expect(manifest.status).toBe(200);
    expect(manifest.data.start_url).toBe('/');
  });
}

test('Makkboz: manual help, session dismissal, permanent footer and preview isolation', async ({ page }) => {
  await page.goto(tenant('makkboz') + '?lang=ar');
  const invite = page.getByTestId('guest-pwa-invitation');
  await expect(invite).toBeVisible();
  await invite.getByRole('button', { name: 'تثبيت تطبيق المطعم' }).click();
  await expect(invite.getByText('طريقة التثبيت', { exact: true })).toBeVisible();
  await invite.getByRole('button', { name: 'ليس الآن' }).click();
  await expect(invite).toHaveCount(0);
  await page.reload();
  await expect(invite).toHaveCount(0);
  await expect(page.getByTestId('guest-pwa-install')).toBeVisible();
  await page.evaluate(() => sessionStorage.removeItem('wayta-guest-install-dismissed-v1'));
  await page.goto(tenant('makkboz') + '?template=classic');
  await expect(invite).toHaveCount(0);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});

test('native prompt is only invoked by explicit tap and installed event hides invitation', async ({ page }) => {
  await page.goto(tenant('classic') + '?lang=en');
  const invite = page.getByTestId('guest-pwa-invitation');
  await expect(invite).toBeVisible();
  await page.evaluate(() => {
    window.__pwaPromptCalls = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.__pwaPromptCalls++; };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });
  expect(await page.evaluate(() => window.__pwaPromptCalls)).toBe(0);
  await invite.getByRole('button', { name: 'Install restaurant app' }).click();
  await expect.poll(() => page.evaluate(() => window.__pwaPromptCalls)).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(invite).toHaveCount(0);
});

test('Table QR keeps original session page and only offers a generic restaurant link', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-wayta-tenant-rewrite-host': 'classic.localhost' });
  await page.goto('/q/pwa-table?lang=en');
  const invite = page.getByTestId('guest-pwa-invitation');
  await expect(invite).toBeVisible();
  const link = invite.getByRole('link', { name: 'Install restaurant app' });
  await expect(link).toHaveAttribute('href', 'https://makkboz.localhost/');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  await expect(page).toHaveURL(/\/q\/pwa-table/);
});

test('a caller-supplied internal rewrite header cannot override the actual tenant', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-wayta-tenant-rewrite-host': 'classic.localhost' });
  await page.goto(tenant('makkboz') + '?lang=en');
  await expect(page.getByTestId('guest-pwa-invitation')).toBeVisible();
  await expect(page).toHaveURL(/makkboz\.localhost/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /https:\/\/makkboz\.localhost\/?$/);
});
