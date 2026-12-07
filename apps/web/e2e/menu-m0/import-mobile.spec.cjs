/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-8: the import review on a phone (320 - 430 px), English LTR and Arabic RTL.
 *
 *   - no horizontal overflow, and the page direction follows the Staff language;
 *   - every interactive control of the review is at least 44 px in both directions (a checkbox is measured by the label
 *     that wraps it, which is what a finger hits);
 *   - the sticky footer sits fully inside the screen, above the mobile navigation, never takes more than 55% of the
 *     height, has no clipped or overflowing control, and a focused field is never left underneath it.
 * Layout evidence in a real browser against the stub; screenshots go to the run's `screenshots/` folder.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const VIEWPORTS = [
  ['320', { width: 320, height: 640 }],
  ['360', { width: 360, height: 740 }],
  ['390', { width: 390, height: 844 }],
  ['430', { width: 430, height: 932 }],
];
const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];
const LONG = 'Slow-roasted organic free-range chicken breast with smoked paprika glaze, charred corn salsa and herbed yoghurt';
const LONG_AR = 'برجر لحم بقري أنجوس مشوي على الفحم مع صوص الجبن الشيدر المدخن والبصل المكرمل وشرائح المخلل البيتي';
const CATEGORIES = [
  { names: { en: 'Starters', ar: 'مقبلات' }, products: [{ en: 'Hummus', ar: 'حمص', price: '25.00' }, { en: LONG, ar: LONG_AR, price: '1250.50', description: LONG }] },
  { names: { en: 'Mains', ar: 'أطباق رئيسية' }, products: [{ en: 'Grilled Chicken', ar: 'دجاج مشوي', price: '95.00' }, { en: 'Kofta Platter', ar: 'طبق كفتة', price: '120.00' }] },
];

/** Controls whose box is smaller than 44 px (by the box a finger hits), or that are cut off by the screen. */
const smallTargets = (page) => page.evaluate(() => {
  const root = document.querySelector('#import-review');
  const offenders = [];
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  for (const el of root.querySelectorAll('button, a[href], select, textarea, input:not([type="hidden"]), summary')) {
    if (!visible(el)) continue;
    const target = el.matches('input[type="checkbox"], input[type="radio"]') ? (el.closest('label') ?? el) : el;
    const r = target.getBoundingClientRect();
    if (r.width < 43.5 || r.height < 43.5) {
      offenders.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  return offenders;
});

/** Where the footer sits, and whether anything inside it spills out. */
const footerFacts = (page) => page.evaluate(() => {
  const footer = document.querySelector('#import-footer');
  const box = footer.getBoundingClientRect();
  const nav = document.querySelector('nav.fixed');
  const navTop = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().top : window.innerHeight;
  const spill = [];
  for (const el of footer.querySelectorAll('button, a, select, label, p, span')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5)) spill.push(el.tagName + ':' + (el.textContent ?? '').trim().slice(0, 24));
  }
  return {
    top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height, navTop,
    viewportHeight: window.innerHeight, viewportWidth: window.innerWidth,
    scrolls: footer.scrollHeight > footer.clientHeight + 1, hScroll: footer.scrollWidth > footer.clientWidth + 1, spill,
  };
});

async function expectUsableFooter(page) {
  const f = await footerFacts(page);
  expect(f.left).toBeGreaterThanOrEqual(-0.5);
  expect(f.right).toBeLessThanOrEqual(f.viewportWidth + 0.5);
  expect(f.top).toBeGreaterThanOrEqual(0);
  expect(f.bottom, 'the footer ends above the mobile navigation').toBeLessThanOrEqual(f.navTop + 0.5);
  expect(f.height, 'the footer leaves most of the screen to the list').toBeLessThanOrEqual(f.viewportHeight * 0.55 + 1);
  expect(f.hScroll, 'no horizontal scrolling inside the footer').toBe(false);
  expect(f.spill, 'nothing in the footer spills outside it').toEqual([]);
}

/** A field further down the list is scrolled into view by focusing it: the sticky footer must not cover it. */
async function expectFocusClearOfFooter(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const field = page.locator('#import-review input[id^="pr-"]').nth(2);
  await field.focus();
  await page.waitForTimeout(150);
  const covered = await page.evaluate(() => {
    const input = document.activeElement.getBoundingClientRect();
    const footer = document.querySelector('#import-footer').getBoundingClientRect();
    return input.bottom > footer.top && input.top < footer.bottom;
  });
  expect(covered, 'the focused field is not left under the sticky footer').toBe(false);
}

for (const [locale, dir] of LOCALES) {
  for (const [label, viewport] of VIEWPORTS) {
    test.describe(`${locale} ${dir} at ${label}px`, () => {
      test.use({ viewport });

      test('the review: no overflow, 44 px targets, a usable footer, no field hidden under it', async ({ page, context }) => {
        await h.openImport(page, context, { locale, importOptions: { categories: CATEGORIES } });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        expect(await h.noOverflow(page)).toBe(true);
        expect(await smallTargets(page)).toEqual([]);
        await expectUsableFooter(page);
        await expectFocusClearOfFooter(page);
        await h.shot(page, `import-review-${locale}-${label}`);
      });

      test('with suggested images the footer is taller and still usable', async ({ page, context }) => {
        const stub = await h.openImport(page, context, { locale, importOptions: { categories: CATEGORIES } });
        await page.getByRole('button', { name: msg(locale, 'import.images.suggest'), exact: true }).click();
        await expect(page.getByText(msg(locale, 'import.images.selected', { count: 3 }))).toBeVisible();
        expect(stub.writes().some((call) => /suggest-images/.test(call.path))).toBe(true);
        expect(await h.noOverflow(page)).toBe(true);
        expect(await smallTargets(page)).toEqual([]);
        await expectUsableFooter(page);
        await expectFocusClearOfFooter(page);
        await h.shot(page, `import-review-images-${locale}-${label}`);
      });

      test('the unconfirmed-approval panel is the tallest state: still inside the screen, controls reachable', async ({ page, context }) => {
        const stub = await h.openImport(page, context, { locale, importOptions: { categories: CATEGORIES } });
        await page.getByRole('button', { name: msg(locale, 'import.images.suggest'), exact: true }).click();
        await expect(page.getByText(msg(locale, 'import.images.selected', { count: 3 }))).toBeVisible();
        stub.fail('POST', /\/approve$/, { times: 1 });
        stub.fail('GET', /\/menu-imports\/[^/]+$/);
        await page.getByRole('button', { name: msg(locale, 'import.images.without'), exact: true }).click();
        await expect(page.locator('[data-import-recovery="locked"]')).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);
        expect(await smallTargets(page)).toEqual([]);
        await expectUsableFooter(page);
        // The recovery action is reachable inside the footer's own scroll, whatever the screen height.
        const refresh = page.getByRole('button', { name: msg(locale, 'import.recovery.refresh'), exact: true });
        await refresh.scrollIntoViewIfNeeded();
        const box = await refresh.boundingBox();
        const facts = await footerFacts(page);
        expect(box.y).toBeGreaterThanOrEqual(facts.top - 0.5);
        expect(box.y + box.height).toBeLessThanOrEqual(facts.bottom + 0.5);
        await h.shot(page, `import-review-locked-${locale}-${label}`);
      });
    });
  }
}

test.describe('the processing card on a phone', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test('the "lost touch" recovery fits 320 px with 44 px actions, in Arabic too', async ({ page, context }) => {
    for (const locale of ['en', 'ar']) {
      const stub = await h.openImport(page, context, { locale, importOptions: { status: 'PROCESSING' }, wait: 'none', prepare: (p) => p.clock.install() });
      stub.fail('GET', /\/menu-imports\/[^/]+$/, { status: 404, code: 'IMPORT_NOT_FOUND' });
      await page.clock.fastForward(3_000);
      const paused = page.locator('[data-poll-paused]');
      await expect(paused).toBeVisible();
      expect(await h.noOverflow(page)).toBe(true);
      for (const control of await paused.locator('button, a[href]').all()) {
        const box = await control.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(43.5);
        expect(box.x + box.width).toBeLessThanOrEqual(320.5);
        expect(box.x).toBeGreaterThanOrEqual(-0.5);
      }
      await h.shot(page, `import-paused-${locale}`);
      await h.stopStub();
    }
  });
});
