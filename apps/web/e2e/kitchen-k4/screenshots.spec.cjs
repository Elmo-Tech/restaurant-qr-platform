/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs these files as CommonJS. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('@playwright/test');
const { createStub, RESTAURANT_ID } = require('../kitchen-k2/stub-api.cjs');
const { crowded } = require('./fixtures.cjs');
const shotDir = process.env.K2_SHOT_DIR;
const label = process.env.K2_LABEL || 'k4';
test.describe.configure({ mode: 'serial' });
test.skip(!shotDir, 'Set K2_SHOT_DIR to capture screenshots');
let stub;
test.beforeAll(async () => {
  stub = createStub({ tickets: crowded('en') });
  await stub.listen(Number(process.env.K2_API_PORT));
});
test.afterAll(async () => { if (stub) await stub.close(); });
for (const locale of ['en', 'ar']) {
  for (const width of [834, 1024, 1280, 1920]) {
    test(`${locale} crowded board at ${width}px`, async ({ browser }) => {
      fs.mkdirSync(shotDir, { recursive: true });
      stub.state.tickets = crowded(locale);
      const context = await browser.newContext({ viewport: { width, height: width === 834 ? 1194 : 900 }, locale: locale === 'ar' ? 'ar-EG' : 'en-US', timezoneId: 'Africa/Cairo', reducedMotion: 'reduce' });
      try {
        await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
        const page = await context.newPage();
        await page.goto(`/staff/restaurants/${RESTAURANT_ID}/kitchen`);
        await page.locator('article').first().waitFor();
        await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: path.join(shotDir, `${label}-${locale}-${width}-crowded.png`) });
      } finally {
        await context.close();
      }
    });
  }
}
