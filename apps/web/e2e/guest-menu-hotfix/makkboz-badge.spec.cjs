/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
const { test, expect } = require('@playwright/test');
const { openMenu } = require('./helpers.cjs');

for (const lang of ['ar', 'en']) {
  for (const appearance of ['light', 'dark']) {
    for (const width of [320, 390, 1280]) {
      test(`Makkboz text-card badges: ${lang}, ${appearance}, ${width}px`, async ({ page, context, baseURL }) => {
        await page.setViewportSize({ width, height: 844 });
        await openMenu(page, context, baseURL, 'makkboz+badges', lang, appearance);
        const cardsButton = page.locator('.m-view-switch button').first();
        if (await cardsButton.getAttribute('aria-pressed') !== 'true') await cardsButton.click();
        const root = page.locator('.makkboz-experience');
        await expect(root).toHaveAttribute('data-m-view', 'cards');
        await expect(root).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
        await expect(root).toHaveAttribute('data-m-theme', appearance);
        const cards = root.locator('.m-card:not(.has-photo)').filter({ has: page.locator('.m-card-tag') });
        await expect(cards).toHaveCount(2);
        await expect(cards.locator('.m-card-tag.is-soldout')).toHaveCount(1);
        for (const card of await cards.all()) {
          await expect(card.locator('.m-card-tag')).toBeVisible();
          await expect(card.locator('.m-card-title')).toBeVisible();
          await expect(card.locator('.m-fav')).toBeVisible();
          const layout = await card.evaluate(element => {
            const rect = selector => {
              const r = element.querySelector(selector).getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
            };
            return { badge: rect('.m-card-tag'), title: rect('.m-card-title'), favorite: rect('.m-fav') };
          });
          const { badge, title, favorite } = layout;
          expect(badge.bottom).toBeLessThanOrEqual(title.top + 1);
          expect(favorite.bottom).toBeLessThanOrEqual(title.top + 1);
          expect(favorite.width).toBeGreaterThanOrEqual(44);
          expect(favorite.height).toBeGreaterThanOrEqual(44);
          if (lang === 'ar') expect(favorite.right).toBeLessThanOrEqual(badge.left + 1);
          else expect(badge.right).toBeLessThanOrEqual(favorite.left + 1);
        }
        // Compact rows intentionally hide these badges, as before.
        await page.locator('.m-view-switch button').nth(1).click();
        await expect(root).toHaveAttribute('data-m-view', 'list');
        for (const badge of await root.locator('.m-card-tag').all()) await expect(badge).toBeHidden();
      });
    }
  }
}
