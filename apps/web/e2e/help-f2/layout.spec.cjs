/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2: Arabic RTL / English LTR, 320-430 px phones, desktop, pages with a sticky action bar, and light / dark tokens.
// Screenshots go to the run's `screenshots/` folder (or K2_SHOT_DIR) as review evidence; they are not asserted pixel by pixel.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];
const PHONES = [320, 360, 390, 430];
const LONG_AR = 'كيف يمكنني إضافة منتج جديد إلى المنيو حتى يتمكن الضيوف من طلبه';
const LONG_EN = 'Could you please explain how I can add a brand new product to my menu so that my guests can order it';

const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Every interactive element of the open dialog, with its size. */
const controls = (panel) => panel.evaluate((root) => {
  const found = [...root.querySelectorAll('a[href], button, input, [tabindex="0"]')].filter((el) => {
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && el.getClientRects().length > 0;
  });
  return found.map((el) => {
    const box = el.getBoundingClientRect();
    return { name: (el.getAttribute('aria-label') || el.innerText || el.placeholder || el.tagName).trim().slice(0, 40), tag: el.tagName, w: box.width, h: box.height };
  });
});

for (const [locale, dir] of LOCALES) {
  test.describe(`${locale.toUpperCase()} ${dir.toUpperCase()}`, () => {
    for (const width of PHONES) {
      test(`phone ${width}px: launcher clear of the bottom navigation, dialog fits, targets >= 44px, no overflow`, async ({ page, context }) => {
        await page.setViewportSize({ width, height: 700 });
        await h.open(page, context, { locale });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);

        const launcher = h.launcher(page);
        await expect(launcher).toBeVisible();
        const launcherBox = await h.inViewport(page, launcher, 'launcher');
        expect(launcherBox.width).toBeGreaterThanOrEqual(44);
        expect(launcherBox.height).toBeGreaterThanOrEqual(44);
        const nav = await page.getByRole('navigation', { name: msg(locale, 'mobileNav.aria') }).boundingBox();
        expect(nav, 'mobile navigation').not.toBeNull();
        expect(h.intersects(launcherBox, nav), 'launcher must not sit on the bottom navigation').toBe(false);
        // The inline-end corner: right in LTR, left in RTL.
        if (dir === 'ltr') expect(launcherBox.x + launcherBox.width / 2).toBeGreaterThan(width / 2);
        else expect(launcherBox.x + launcherBox.width / 2).toBeLessThan(width / 2);

        const panel = await h.openPanel(page, locale);
        await expect(panel).toHaveCSS('direction', dir);
        const panelBox = await h.inViewport(page, panel, 'dialog');
        expect(panelBox.width).toBeLessThanOrEqual(width + 1);
        expect(panelBox.y + panelBox.height).toBeGreaterThanOrEqual(700 - 1); // a bottom sheet
        const input = h.searchInput(panel);
        await h.inViewport(page, input, 'search box');
        await h.inViewport(page, panel.getByRole('button', { name: msg(locale, 'help.send'), exact: true }), 'ask button');
        await h.inViewport(page, panel.getByRole('button', { name: msg(locale, 'help.close') }).first(), 'close button');
        // The search box keeps a 16px font so iOS does not zoom the page on focus.
        expect(await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);

        await h.ask(panel, locale === 'ar' ? LONG_AR : LONG_EN);
        await expect(panel.locator('[data-help-answer="products.add"]')).toBeVisible();
        for (const control of await controls(panel)) {
          expect(control.h, `${control.tag} "${control.name}" height`).toBeGreaterThanOrEqual(43.5);
          expect(control.w, `${control.tag} "${control.name}" width`).toBeGreaterThanOrEqual(43.5);
        }
        expect(await noOverflow(page), 'page overflows sideways').toBe(true);
        const threadFits = await panel.locator('[data-help-thread]').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
        expect(threadFits, 'the conversation scrolls sideways').toBe(true);
        if (width === 390) await h.shot(page, `f2-phone-${locale}-${width}`);
      });
    }

    test('desktop 1365px: a card in the inline-end corner, above the Guest-menu button slot', async ({ page, context }) => {
      await h.open(page, context, { locale });
      const launcher = h.launcher(page);
      const launcherBox = await h.inViewport(page, launcher, 'launcher');
      if (dir === 'ltr') expect(launcherBox.x + launcherBox.width / 2).toBeGreaterThan(1365 / 2);
      else expect(launcherBox.x + launcherBox.width / 2).toBeLessThan(1365 / 2);
      // The Guest-menu button owns the bottom 4.5rem (+ its 0.5rem chip) of this corner: nothing of the launcher is there.
      expect(900 - (launcherBox.y + launcherBox.height)).toBeGreaterThanOrEqual(5 * 16 - 1);

      const panel = await h.openPanel(page, locale);
      const box = await h.inViewport(page, panel, 'dialog');
      expect(box.width).toBeLessThanOrEqual(26 * 16 + 1);
      expect(box.height).toBeLessThanOrEqual(40 * 16 + 1);
      if (dir === 'ltr') expect(box.x).toBeGreaterThan(1365 / 2);
      else expect(box.x + box.width).toBeLessThan(1365 / 2);
      await h.ask(panel, locale === 'ar' ? 'مواعيد العمل' : 'opening hours');
      await expect(panel.locator('[data-help-answer="branches.hours"]')).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      await h.shot(page, `f2-desktop-${locale}`);
    });

    test('mixed Arabic / English: Latin product words inside Arabic keep their direction, the query echoes as typed', async ({ page, context }) => {
      await h.open(page, context, { locale });
      const panel = await h.openPanel(page, locale);
      const mixed = locale === 'ar' ? 'سعر منتج Burger 120 جنيه' : 'price of Burger عادي 120';
      await h.ask(panel, mixed);
      const echoed = panel.locator('[role="log"] p[dir="auto"]').first();
      await expect(echoed).toContainText('Burger');
      await expect(echoed).toHaveAttribute('dir', 'auto');
      expect(await noOverflow(page)).toBe(true);
    });
  });
}

test('pages with a sticky action bar: on a phone the entry moves to the page header, on desktop the launcher stays', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await h.open(page, context, { path: '/menu/products/new' });
  await expect(h.launcher(page)).toBeHidden();
  const entry = h.headerEntry(page);
  await expect(entry).toBeVisible();
  const box = await h.inViewport(page, entry, 'header entry');
  expect(box.height).toBeGreaterThanOrEqual(44);
  const panel = await h.openPanel(page, 'en', entry);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(entry).toBeFocused();

  await page.setViewportSize({ width: 1365, height: 900 });
  await expect(h.launcher(page)).toBeVisible();
  await expect(entry).toBeHidden();
});

test('pages without a sticky bar never show the header entry', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await h.open(page, context, { path: '/menu' });
  await expect(h.headerEntry(page)).toHaveCount(0);
  await expect(h.launcher(page)).toBeVisible();
});

test('it exists on every kind of Staff page, whatever the member can open', async ({ page, context }) => {
  for (const path of ['/menu', '/subscription', '/settings/branches', '/menu/products/new']) {
    await h.open(page, context, { path, permissions: ['orders.view'] });
    const visible = (await h.launcher(page).isVisible()) || (await h.headerEntry(page).isVisible());
    expect(visible, `help is reachable on ${path}`).toBe(true);
  }
});

/** Light and dark: every colour comes from the Staff design tokens, so a dark token set re-themes it with legible contrast. */
const DARK_TOKENS = `:root {
  --color-background: #0f1216; --color-foreground: #f1f3f6;
  --color-card: #171b21; --color-card-foreground: #f1f3f6;
  --color-muted: #232932; --color-muted-foreground: #aab3c0;
  --color-border: #343b46; --color-input: #343b46; --color-ring: #ff9a3d;
  --color-primary: #ff9a3d; --color-primary-foreground: #1a1204;
  --color-secondary: #232932; --color-secondary-foreground: #f1f3f6;
  --color-accent: #3a2a14; --color-accent-foreground: #ffc58a;
  --color-warning: #fbbf24; --color-warning-soft: #3a2c0b;
  --color-info: #7aa7ff; --color-info-soft: #14243f;
}`;

const luminance = ([r, g, b]) => {
  const channel = (value) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** Resolves any computed CSS colour (including oklab / color-mix results) to sRGB through a canvas. */
const resolveColors = (page, selectors) => page.evaluate((list) => {
  const canvas = document.createElement('canvas');
  canvas.width = 1; canvas.height = 1;
  const context2d = canvas.getContext('2d', { willReadFrequently: true });
  const toRgb = (value) => { context2d.clearRect(0, 0, 1, 1); context2d.fillStyle = '#000'; context2d.fillStyle = value; context2d.fillRect(0, 0, 1, 1); return [...context2d.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  return list.map(({ selector, name }) => {
    const el = document.querySelector(selector);
    const style = getComputedStyle(el);
    return { name, bg: toRgb(style.backgroundColor), fg: toRgb(style.color) };
  });
}, selectors);

for (const scheme of ['light', 'dark']) {
  for (const [locale] of LOCALES) {
    test(`${scheme} theme, ${locale}: surfaces follow the tokens and text stays legible (>= 4.5:1)`, async ({ page, context }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await h.open(page, context, { locale, restaurant: { contact: { whatsapp: null } }, features: { WHATSAPP_ORDERING: true } });
      if (scheme === 'dark') await page.addStyleTag({ content: DARK_TOKENS });
      const panel = await h.openPanel(page, locale);
      await h.ask(panel, locale === 'ar' ? 'تفعيل واتساب' : 'enable whatsapp ordering');
      await expect(panel.locator('[data-help-answer="whatsapp.ordering"] [data-help-note="warning"]')).toBeVisible();

      const results = await resolveColors(page, [
        { selector: '[data-help-panel]', name: 'dialog' },
        { selector: '[data-help-answer]', name: 'assistant bubble' },
        { selector: '[data-help-answer] [data-help-note="warning"]', name: 'warning note' },
        { selector: '[data-help-answer] [data-help-note="info"]', name: 'info note' },
        { selector: '[role="log"] p[dir="auto"]', name: 'your message' },
        { selector: '[data-help-answer] a[data-help-action]', name: 'page button' },
        { selector: '[data-help-tray] [data-help-question]', name: 'suggestion' },
        { selector: '[data-help-topic]', name: 'topic' },
      ]);
      for (const { name, bg, fg } of results) {
        expect(contrast(bg, fg), `${name}: ${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      const dialogBg = results[0].bg;
      if (scheme === 'dark') expect(luminance(dialogBg), 'dark surface').toBeLessThan(0.05);
      else expect(luminance(dialogBg), 'light surface').toBeGreaterThan(0.8);
      await h.shot(page, `f2-${scheme}-${locale}`);
    });
  }
}
