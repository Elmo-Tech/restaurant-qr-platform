/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-10 design review, PR 1: three layout defects of the Product editor found in the review
 * (docs/03-ui-ux/wayta-approved/evidence/menu-6a-10-design-review/REVIEW.md, section 3.3):
 *
 *   1. the sticky header (150 px) sat over the top of the sticky Guest preview (128 px offset);
 *   2. the preview card cut size names to "Sin…" / "Do…" / "Tri…";
 *   3. the floating Help button covered the last lines of the sticky preview.
 *
 * Layout assertions only (geometry in a real browser against the stub API): no save, price or availability behaviour is
 * exercised here, and nothing about the Backend is claimed. EN LTR and AR RTL, desktop (>= 1280, where the preview is
 * docked and sticky) and the unchanged stacked layout below it.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct, ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const SIZED = pid(93);
const SIZES = [
  { id: 'dddddddd-0000-4000-8000-000000009301', name: 'Small', ar: 'صغير', price: '40.00', isDefault: true },
  { id: 'dddddddd-0000-4000-8000-000000009302', name: 'Medium', ar: 'وسط', price: '55.00', isDefault: false },
  { id: 'dddddddd-0000-4000-8000-000000009303', name: 'Large with extra whipped cream', ar: 'كبير مع كريمة إضافية', price: '70.00', isDefault: false },
];

/** A product with three sizes, a percentage discount (the widest price lockup) and a description: the case the review captured. */
const withSizedProduct = (stub) => {
  stub.state.products.push(makeProduct({
    n: 93, categoryId: ID.catDrinks, name: 'Iced Latte', description: 'Espresso over milk and ice.', price: '40.00', order: 9, featured: true,
    discount: { enabled: true, type: 'PERCENTAGE', value: '15.00', startsOn: null, endsOn: null },
    ar: { name: 'لاتيه مثلج', description: 'إسبريسو فوق الحليب والثلج.' },
  }));
  stub.state.variantsByProduct[SIZED] = SIZES.map((size, index) => ({
    id: size.id, status: 'ACTIVE', name: size.name, price: size.price, displayOrder: index, isDefault: size.isDefault, discountApplies: true, canDelete: true,
  }));
  SIZES.forEach((size) => { stub.state.variantTranslations[size.id] = { ar: { locale: 'ar', name: size.ar } }; });
};

const DESKTOP = [['1365', { width: 1365, height: 768 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }]];
const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];
const FLOATING_BUTTONS_CLEARANCE = 136; // the Help launcher sits 5.5rem above the bottom edge and is 48 px tall; the Guest Menu button is below it

const aside = (page) => page.locator('form aside');
const previewCard = (page) => aside(page).locator('article');
const sizeRows = (page) => previewCard(page).locator('ul > li');

async function openSized(page, context, locale) {
  await h.openEditor(page, context, SIZED, { locale, before: withSizedProduct });
  await expect(previewCard(page)).toBeVisible();
  await expect(sizeRows(page)).toHaveCount(3);
}

/** Geometry the three defects are about, in CSS pixels. */
const geometry = (page) => page.evaluate(() => {
  const rect = (el) => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, width: b.width, height: b.height }; };
  const form = document.querySelector('form');
  const header = form.firstElementChild;
  const asideEl = document.querySelector('form aside');
  const launcher = document.querySelector('[data-help-launcher]');
  const paragraphs = [...asideEl.querySelectorAll('section p')];
  const last = paragraphs[paragraphs.length - 1];
  return {
    viewport: { w: window.innerWidth, h: window.innerHeight },
    header: rect(header), aside: rect(asideEl), launcher: launcher ? rect(launcher) : null, lastNote: last ? rect(last) : null,
    headerVar: form.style.getPropertyValue('--product-header-h'), position: getComputedStyle(asideEl).position,
    scrollable: asideEl.scrollHeight > asideEl.clientHeight + 1,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});

for (const [vpName, viewport] of DESKTOP) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px`, () => {
      test.use({ viewport });

      test('the sticky Guest preview starts below the sticky header and fits the space left', async ({ page, context }) => {
        await openSized(page, context, locale);
        const before = await geometry(page);
        expect(before.position).toBe('sticky');
        await page.evaluate(() => window.scrollTo(0, 700));
        await page.waitForTimeout(150);
        await h.shot(page, `editor-layout-${locale}-${vpName}-scrolled`);
        const g = await geometry(page);
        expect(g.header.top).toBeGreaterThanOrEqual(0);
        expect(g.aside.top, 'the preview starts at or below the header\'s bottom edge').toBeGreaterThanOrEqual(g.header.bottom - 0.5);
        expect(g.aside.bottom, 'the preview never extends past the viewport').toBeLessThanOrEqual(g.viewport.h + 0.5);
        expect(g.overflowX).toBe(false);
        // The offset follows the header's real height, whatever the header wraps to.
        expect(Number.parseInt(before.headerVar, 10)).toBe(Math.ceil(before.header.height));
      });

      test('the end of the preview scrolls clear of the floating Help button (Card and Product page)', async ({ page, context }) => {
        await openSized(page, context, locale);
        await page.evaluate(() => window.scrollTo(0, 700));
        for (const view of ['card', 'page']) {
          if (view === 'page') await aside(page).getByRole('button', { name: msg(locale, 'product.preview.viewPage') }).click();
          // Scroll the preview itself to its end, as a user would.
          await aside(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
          await page.waitForTimeout(150);
          await h.shot(page, `editor-layout-${locale}-${vpName}-preview-end-${view}`);
          const g = await geometry(page);
          expect(g.lastNote, `${view} view has its closing note`).not.toBeNull();
          expect(g.lastNote.bottom, `${view}: the last line ends above the floating buttons`).toBeLessThanOrEqual(g.viewport.h - FLOATING_BUTTONS_CLEARANCE + 0.5);
          if (g.launcher) {
            const horizontal = g.lastNote.right > g.launcher.left && g.lastNote.left < g.launcher.right;
            const vertical = g.lastNote.bottom > g.launcher.top && g.lastNote.top < g.launcher.bottom;
            expect(horizontal && vertical, `${view}: the Help button does not cover the last line`).toBe(false);
          }
          expect(g.aside.bottom).toBeLessThanOrEqual(g.viewport.h + 0.5);
        }
      });

      test('size names in the preview card are shown in full, not cut to an ellipsis', async ({ page, context }) => {
        await openSized(page, context, locale);
        await h.shot(page, `editor-layout-${locale}-${vpName}-sizes`, { clip: await aside(page).boundingBox() });
        const rows = sizeRows(page);
        for (let index = 0; index < SIZES.length; index += 1) {
          const name = rows.nth(index).locator('span').first();
          await expect(name).toHaveText(SIZES[index].name);
          const clipped = await name.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis');
          expect(clipped, `size "${SIZES[index].name}" is not clipped`).toBe(false);
        }
        // Each price stays inside the card.
        const card = await previewCard(page).boundingBox();
        for (let index = 0; index < SIZES.length; index += 1) {
          const box = await rows.nth(index).boundingBox();
          expect(box.x).toBeGreaterThanOrEqual(card.x - 1);
          expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 1);
        }
      });
    });
  }
}

test.describe('the Arabic content language of the preview', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('Arabic size names are shown in full and the card is right-to-left', async ({ page, context }) => {
    await openSized(page, context, 'en');
    // Scoped to the form: the sidebar's own language switch also says "العربية" and changes the Staff UI language.
    await page.locator('form').getByRole('button', { name: /العربية/ }).first().click();
    const rows = sizeRows(page);
    await expect(rows).toHaveCount(3);
    for (let index = 0; index < SIZES.length; index += 1) {
      const name = rows.nth(index).locator('span').first();
      await expect(name).toHaveText(SIZES[index].ar);
      expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
    }
    await expect(previewCard(page).locator('xpath=ancestor::*[@dir="rtl"]').first()).toBeVisible();
    await h.shot(page, 'editor-layout-arabic-content-1440', { clip: await aside(page).boundingBox() });
  });
});

for (const [vpName, viewport] of [['1024', { width: 1024, height: 768 }], ['768', { width: 768, height: 1024 }], ['390', { width: 390, height: 844 }], ['320', { width: 320, height: 640 }]]) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`stacked layout ${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px (unchanged)`, () => {
      test.use({ viewport });

      test('the preview stays in normal flow below the form, with whole size names and no horizontal overflow', async ({ page, context }) => {
        await openSized(page, context, locale);
        const g = await geometry(page);
        expect(g.position, 'not sticky below 1280px').toBe('static');
        expect(g.scrollable).toBe(false);
        expect(g.overflowX).toBe(false);
        const rows = sizeRows(page);
        for (let index = 0; index < SIZES.length; index += 1) {
          const name = rows.nth(index).locator('span').first();
          expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
        }
        // Save stays reachable: the header button on desktop widths, the sticky bar on phones.
        await expect(h.saveButton(page).first()).toBeAttached();
        await h.shot(page, `editor-layout-${locale}-${vpName}-stacked`);
      });
    });
  }
}

// The review's owner decision (DEC-079) forbids changing the editor or Guest preview dimensions: the form column and the
// 380 px preview column are exactly what the measurements in the review recorded.
for (const [vpName, viewport, editorWidth] of [['1365', DESKTOP[0][1], 625], ['1440', DESKTOP[1][1], 700], ['1920', DESKTOP[2][1], 1116]]) {
  test(`the editor column (${editorWidth}px) and the Guest preview column (380px) keep their widths at ${vpName}px`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    await openSized(page, context, 'en');
    const widths = await page.evaluate(() => {
      const grid = document.querySelector('form > div.grid');
      return { editor: grid.children[0].getBoundingClientRect().width, previewCard: document.querySelector('form aside section').getBoundingClientRect().width };
    });
    expect(Math.round(widths.editor)).toBe(editorWidth);
    expect(Math.round(widths.previewCard)).toBe(380);
  });
}

test('a product without sizes keeps its single price and the same preview geometry', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await h.openEditor(page, context, pid(5));
  await expect(previewCard(page)).toBeVisible();
  await expect(sizeRows(page)).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 500));
  const g = await geometry(page);
  expect(g.aside.top).toBeGreaterThanOrEqual(g.header.bottom - 0.5);
  expect(g.overflowX).toBe(false);
});
