/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
const { test } = require('@playwright/test');
const path = require('node:path');
const fs = require('node:fs');
const { VIDEO, openMakkboz, openSheetWithAdd, optionRow } = require('./helpers.cjs');

/**
 * Review captures of the customer's video scenario (Makkboz, 260 + 25 + 60 + 60 + 80, last option selected).
 * Works on the baseline checkout too (it uses only roles and labels), so the same file produces "before" and
 * "after". Set GH_SHOT_DIR and GH_LABEL=before|after; the Playwright video of each test is kept as well.
 *   GH_SHOT_DIR=/tmp/shots GH_LABEL=after bash apps/web/e2e/guest-menu-hotfix/run.sh product-sheet-screenshots.spec.cjs
 */
test.use({
  launchOptions: {
    ignoreDefaultArgs: ['--hide-scrollbars'],
    ...(process.env.GH_CHROMIUM_EXECUTABLE ? { executablePath: process.env.GH_CHROMIUM_EXECUTABLE } : {}),
  },
  video: { mode: 'on', size: { width: 947, height: 459 } },
});

const SHOTS = [
  { name: 'desktop-ar-light', lang: 'ar', appearance: 'light', width: 1894, height: 918 },
  { name: 'desktop-en-dark', lang: 'en', appearance: 'dark', width: 1280, height: 800 },
  { name: 'mobile-ar-light', lang: 'ar', appearance: 'light', width: 390, height: 844 },
  { name: 'mobile-en-dark', lang: 'en', appearance: 'dark', width: 390, height: 844 },
];

for (const shot of SHOTS) {
  test(`capture ${shot.name}`, async ({ page, context, baseURL }) => {
    test.skip(!process.env.GH_SHOT_DIR || !process.env.GH_LABEL, 'Set GH_SHOT_DIR and GH_LABEL to capture screenshots.');
    fs.mkdirSync(process.env.GH_SHOT_DIR, { recursive: true });
    const out = (suffix) => path.join(process.env.GH_SHOT_DIR, `${process.env.GH_LABEL}-${shot.name}-${suffix}.png`);
    await page.setViewportSize({ width: shot.width, height: shot.height });
    const v = VIDEO[shot.lang];
    await openMakkboz(page, context, baseURL, { lang: shot.lang, appearance: shot.appearance, view: 'CARDS', classicScrollbars: true });
    const dialog = await openSheetWithAdd(page, shot.lang, v.cordon);
    await page.waitForTimeout(400);
    await page.screenshot({ path: out('1-open') });
    for (const index of [1, 2, 3]) await optionRow(dialog, v.extras[index]).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: out('2-three-selected') });
    await optionRow(dialog, v.extras[9]).click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: out('3-limit-reached') });
  });
}

test('capture card focus ring and cursor target', async ({ page, context, baseURL }) => {
  test.skip(!process.env.GH_SHOT_DIR || !process.env.GH_LABEL, 'Set GH_SHOT_DIR and GH_LABEL to capture screenshots.');
  fs.mkdirSync(process.env.GH_SHOT_DIR, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const view of ['CARDS', 'LIST']) {
    await openMakkboz(page, context, baseURL, { lang: 'ar', appearance: 'light', view });
    const card = page.locator('article.m-card').filter({ hasText: VIDEO.ar.long }).first();
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const opener = card.locator('.m-card-open');
    if (await opener.count()) {
      await opener.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
    }
    await page.waitForTimeout(300);
    const box = await card.boundingBox();
    const pad = 10; // the focus ring is drawn outside the card box
    await page.screenshot({
      path: path.join(process.env.GH_SHOT_DIR, `${process.env.GH_LABEL}-card-${view.toLowerCase()}-keyboard-focus.png`),
      clip: { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad },
    });
  }
});
