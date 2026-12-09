/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-10 PR 2 (DEC-079): the optional, collapsed-by-default, overlay-only Product Navigator of the Product editor,
 * and the section-jump offset that follows the measured sticky header.
 *
 * Browser evidence against the in-process stub API (no Backend). What is asserted:
 *   - desktop only (>= 1024 px), edit mode only, collapsed by default, zero requests when opened, and NO change to the editor
 *     column (625 / 700 / 1116 px), the Guest preview column (380 px), the header height or the page height while open;
 *   - search, Category filter, current-product highlight, empty results, Arabic search spellings, long names;
 *   - rows and previous / next are real links with the Menu context; deep links, Back and Forward;
 *   - every path to another product (row click, previous, next, keyboard Enter, Back to Menu) goes through the unsaved-change
 *     guard: declined = nothing moves and nothing typed is lost; accepted = navigates; clean = no prompt; no write is ever sent;
 *   - focus (into the search box, back to the trigger), Escape, outside press, Tab out, arrow / Home / End keys, Enter in the
 *     search box never Saves the form;
 *   - loading / failed / late catalogue reads of the destination page, a catalogue read that fails before any navigator exists;
 *   - EN LTR and AR RTL, 1365 / 1440 / 1920 px, and the unchanged mobile and tablet editor below 1024 px;
 *   - the section pills scroll each section to just below the header, whatever height the header has.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct, ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const DESKTOP = [['1365', { width: 1365, height: 768 }], ['1440', { width: 1440, height: 900 }], ['1920', { width: 1920, height: 1080 }]];
const EDITOR_WIDTH = { 1365: 625, 1440: 700, 1920: 1116 };
const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];
const HEADER_HEIGHT = 150; // measured on main before this PR (editor-layout fixture, all three widths, EN and AR)

const trigger = (page) => page.locator('[data-product-navigator-trigger]');
const panel = (page) => page.locator('[data-product-navigator-panel]');
const navRows = (page) => panel(page).locator('[data-nav-row]');
const prevLink = (page) => page.locator('[data-product-nav="previous"]');
const nextLink = (page) => page.locator('[data-product-nav="next"]');
const search = (page, locale = 'en') => panel(page).getByRole('searchbox', { name: msg(locale, 'product.navigator.searchLabel') });
const categorySelect = (page, locale = 'en') => panel(page).getByRole('combobox', { name: msg(locale, 'product.navigator.categoryLabel') });
const heading = (page) => page.getByRole('heading', { level: 1 });
const rowNames = (page) => navRows(page).evaluateAll((els) => els.map((el) => el.querySelector('[data-nav-name]').textContent.trim()));
const rowOf = (page, name) => navRows(page).filter({ hasText: name });
const productPath = (id) => h.EDIT(id);
const pathOf = (page) => new URL(page.url()).pathname;
const queryOf = (page) => Object.fromEntries(new URL(page.url()).searchParams);

/** The turn of a previous / next chevron (drawn pointing left): 0deg = left, 180deg = right. A property never set computes to `none`. */
const rotate = async (page, kind) => {
  const value = await page.locator(`[data-product-nav="${kind}"] svg`).evaluate((el) => getComputedStyle(el).rotate);
  return value === 'none' ? '0deg' : value;
};

const open = async (page) => { await trigger(page).click(); await expect(panel(page)).toBeVisible(); };

/** Layout facts the navigator must never change. */
const layout = (page) => page.evaluate(() => {
  const form = document.querySelector('form');
  const grid = document.querySelector('form > div.grid');
  const aside = document.querySelector('form aside');
  return {
    editor: Math.round(grid.children[0].getBoundingClientRect().width),
    preview: Math.round(document.querySelector('form aside section').getBoundingClientRect().width),
    asideWidth: Math.round(aside.getBoundingClientRect().width),
    header: form.firstElementChild.getBoundingClientRect().height,
    headerVar: form.style.getPropertyValue('--product-header-h'),
    pageHeight: document.documentElement.scrollHeight,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});

/* ----------------------------------------------------------------- fixtures */

const LONG_NAME = 'Charcoal-Grilled Chicken Shawarma Family Platter with Garlic Sauce, Pickles, Fries and a Very Long Name';
const UNBROKEN = 'Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilistic';
const AR_LONG = 'طبق الشاورما الدجاج المشوي على الفحم العائلي مع صلصة الثوم والمخلل والبطاطس المقلية باسم طويل جدا';

/** The default catalogue plus products that stress names, scrolling and Arabic search. */
const richCatalogue = (stub) => {
  stub.state.products.push(
    makeProduct({ n: 21, categoryId: ID.catDrinks, name: LONG_NAME, description: 'Long name', price: '99.00', order: 3, availability: 'SOLD_OUT', status: 'INACTIVE' }),
    makeProduct({ n: 22, categoryId: ID.catDrinks, name: UNBROKEN, price: '10.00', order: 4 }),
    makeProduct({ n: 23, categoryId: ID.catDrinks, name: AR_LONG, price: '10.00', order: 5 }),
    makeProduct({ n: 24, categoryId: ID.catDrinks, name: 'شاورما دجاج', description: 'ساندوتش', price: '60.00', order: 6 }),
  );
};

const manyProducts = (count) => (stub) => {
  for (let i = 0; i < count; i += 1) {
    stub.state.products.push(makeProduct({ n: 300 + i, categoryId: i % 2 ? ID.catBurgers : ID.catDrinks, name: `Bulk item ${String(i + 1).padStart(3, '0')}`, price: '10.00', order: 10 + i }));
  }
};

const CLASSIC = pid(1); const SPICY = pid(2); const VEGGIE = pid(3); const SMASH = pid(4); const MINT = pid(5); const SHAKSHUKA = pid(8);

/* ------------------------------------------------------------- collapsed by default */

test.describe('collapsed by default, desktop and edit mode only', () => {
  test.use({ viewport: { width: 1365, height: 768 } });

  test('the Products button is in the header, collapsed, with no panel and no request when opened', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    await expect(trigger(page)).toBeVisible();
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger(page)).toHaveText(msg('en', 'product.navigator.open'));
    await expect(panel(page)).toHaveCount(0);
    // It lives in the existing editor header, beside Back to Menu.
    expect(await trigger(page).evaluate((el) => el.closest('form').firstElementChild.contains(el))).toBe(true);
    const calls = stub.state.calls.length;
    await open(page);
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'true');
    await page.waitForTimeout(400);
    expect(stub.state.calls.length, 'opening the navigator reads nothing').toBe(calls);
    expect(stub.writes()).toHaveLength(0);
  });

  test('a product being created has no navigator', async ({ page, context }) => {
    await h.openNew(page, context);
    await expect(trigger(page)).toHaveCount(0);
    await expect(prevLink(page)).toHaveCount(0);
  });

  for (const [width, height] of [[1023, 768], [768, 1024], [390, 844], [320, 640]]) {
    for (const [locale, dir] of LOCALES) {
      test(`not rendered at ${width}px (${locale.toUpperCase()} ${dir.toUpperCase()}): the editor is the unchanged focused editor`, async ({ page, context }) => {
        await page.setViewportSize({ width, height });
        await h.openEditor(page, context, SPICY, { locale });
        await expect(trigger(page)).toHaveCount(0);
        await expect(prevLink(page)).toHaveCount(0);
        await expect(nextLink(page)).toHaveCount(0);
        await expect(page.locator('[data-product-navigator-panel]')).toHaveCount(0);
        expect(await h.noOverflow(page)).toBe(true);
        await expect(h.saveButton(page).first()).toBeAttached();
        await h.shot(page, `navigator-absent-${locale}-${width}`);
      });
    }
  }

  test('it appears at 1024px and goes away again when the window becomes narrower, closing an open panel', async ({ page, context }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await h.openEditor(page, context, SPICY);
    await open(page);
    expect(await h.noOverflow(page)).toBe(true);
    await page.setViewportSize({ width: 900, height: 768 });
    await expect(trigger(page)).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1100, height: 768 });
    await expect(trigger(page)).toBeVisible();
    await expect(panel(page)).toHaveCount(0); // back, but collapsed again
  });
});

/* ------------------------------------------------------------- overlay only: dimensions */

for (const [name, viewport] of DESKTOP) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`overlay-only at ${name}px ${locale.toUpperCase()} ${dir.toUpperCase()}`, () => {
      test.use({ viewport });

      test('opening and closing changes no dimension: editor, Guest preview, header and page are identical', async ({ page, context }) => {
        await h.openEditor(page, context, SPICY, { locale, before: richCatalogue });
        const closed = await layout(page);
        expect(closed.editor).toBe(EDITOR_WIDTH[name]);
        expect(closed.preview).toBe(380);
        expect(closed.header, 'the header keeps the height it had before the navigator').toBe(HEADER_HEIGHT);
        await open(page);
        await page.waitForTimeout(150);
        const opened = await layout(page);
        expect(opened).toEqual(closed);
        // It covers part of the editor: inside the header's width, over the editor column, never wider than 26rem.
        const box = await panel(page).boundingBox();
        const header = await page.locator('form').first().evaluate((form) => { const r = form.firstElementChild.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; });
        expect(box.x).toBeGreaterThanOrEqual(header.left - 0.5);
        expect(box.x + box.width).toBeLessThanOrEqual(header.right + 0.5);
        expect(box.width).toBeLessThanOrEqual(416 + 0.5);
        expect(box.y).toBeGreaterThanOrEqual(header.bottom);
        expect(box.y + box.height, 'inside the viewport').toBeLessThanOrEqual(viewport.height + 0.5);
        expect(await panel(page).evaluate((el) => getComputedStyle(el).position)).toBe('absolute');
        await h.shot(page, `pr2-navigator-open-${locale}-${name}`);
        await page.keyboard.press('Escape');
        await expect(panel(page)).toHaveCount(0);
        expect(await layout(page)).toEqual(closed);
        await h.shot(page, `pr2-navigator-closed-${locale}-${name}`);
      });

      test('the panel stays inside the viewport and scrolls its own list when the page is scrolled and the catalogue is long', async ({ page, context }) => {
        await h.openEditor(page, context, SPICY, { locale, before: manyProducts(60) });
        await page.evaluate(() => window.scrollTo(0, 600));
        await page.waitForTimeout(150);
        const before = await layout(page);
        await open(page);
        const box = await panel(page).boundingBox();
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5);
        const list = panel(page).getByRole('group', { name: msg(locale, 'product.navigator.listLabel') });
        expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight + 10), 'the list scrolls inside the panel').toBe(true);
        expect(await page.evaluate(() => window.scrollY), 'opening does not scroll the page').toBe(600);
        expect((await layout(page)).pageHeight).toBe(before.pageHeight);
        await h.shot(page, `navigator-long-list-${locale}-${name}`);
      });
    });
  }
}

/* ------------------------------------------------------------- content, search, filter */

test.describe('listing, search and Category filter', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('lists the products of the current Menu in Menu order, highlights the current one and states hidden / sold out in text', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    expect(await rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash', 'Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(panel(page).getByText('Shakshuka'), 'a product of another Menu is not listed').toHaveCount(0);
    await expect(panel(page).getByRole('heading', { level: 3 })).toHaveText(['Burgers', 'Drinks']);
    const current = rowOf(page, 'Spicy Chicken Burger');
    await expect(current).toHaveAttribute('aria-current', 'true');
    await expect(current).toContainText(msg('en', 'product.navigator.current'));
    await expect(navRows(page).and(page.locator('[aria-current]'))).toHaveCount(1);
    await expect(rowOf(page, 'Veggie Burger')).toContainText(msg('en', 'product.navigator.hidden'));
    await expect(rowOf(page, 'Double Smash')).toContainText(msg('en', 'product.navigator.soldOut'));
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.count', { shown: 7, total: 7 }));
    await expect(panel(page)).toHaveAttribute('role', 'dialog');
    await expect(panel(page)).toHaveAttribute('aria-modal', 'false');
    const labelId = await panel(page).getAttribute('aria-labelledby');
    await expect(page.locator(`[id="${labelId}"]`)).toHaveText(msg('en', 'product.navigator.title'));
    await expect(panel(page)).toContainText(msg('en', 'product.navigator.menuScope', { menu: 'Main Menu' }));
    await expect(trigger(page)).toHaveAttribute('aria-controls', await panel(page).getAttribute('id'));
  });

  test('the other Menu lists its own products', async ({ page, context }) => {
    await h.openEditor(page, context, SHAKSHUKA);
    await open(page);
    expect(await rowNames(page)).toEqual(['Shakshuka']);
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.onlyOne'));
    await expect(prevLink(page)).toBeDisabled();
    await expect(nextLink(page)).toBeDisabled();
  });

  test('search narrows the list (every word, any case, name or description) and announces the count', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await search(page).fill('BURGER');
    expect(await rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger']);
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.count', { shown: 3, total: 7 }));
    await search(page).fill('crispy chili');
    expect(await rowNames(page)).toEqual(['Spicy Chicken Burger']);
    await search(page).fill('cold brew');
    expect(await rowNames(page)).toEqual(['Iced Coffee']);
  });

  test('the Category filter narrows the list, lists counts, and combines with search', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    const options = await categorySelect(page).locator('option').allTextContents();
    expect(options).toEqual([msg('en', 'product.navigator.allCategories'), 'Burgers (4)', 'Drinks (3)']);
    await categorySelect(page).selectOption({ label: 'Drinks (3)' });
    expect(await rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await search(page).fill('burger');
    expect(await rowNames(page)).toEqual([]);
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.noMatch'));
    await categorySelect(page).selectOption({ label: 'Burgers (4)' });
    expect(await rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger']);
  });

  test('empty results explain themselves, offer Clear, and Clear restores the list and returns focus to search', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await search(page).fill('zzz-no-such-product');
    await expect(navRows(page)).toHaveCount(0);
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.noMatch'));
    await h.shot(page, 'pr2-navigator-empty-en-1440');
    await panel(page).getByRole('button', { name: msg('en', 'product.navigator.clearFilters') }).click();
    await expect(navRows(page)).toHaveCount(7);
    await expect(search(page)).toHaveValue('');
    await expect(search(page)).toBeFocused();
  });

  test('closing and reopening starts clean: no search text, All categories', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await search(page).fill('cola');
    await categorySelect(page).selectOption({ label: 'Drinks (3)' });
    await page.keyboard.press('Escape');
    await open(page);
    await expect(search(page)).toHaveValue('');
    await expect(categorySelect(page)).toHaveValue('ALL');
    await expect(navRows(page)).toHaveCount(7);
  });

  test('Arabic search ignores diacritics and the alef / taa-marbuta spellings; a long Arabic query or regex characters never break it', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY, { before: richCatalogue });
    await open(page);
    await search(page).fill('شَاوِرْمَا');
    expect(await rowNames(page)).toEqual([AR_LONG, 'شاورما دجاج']); // both names contain the word
    await search(page).fill('شاورما دجاج');
    expect(await rowNames(page)).toEqual([AR_LONG, 'شاورما دجاج']);
    await search(page).fill('ساندوتش');
    expect(await rowNames(page)).toEqual(['شاورما دجاج']); // the description
    await search(page).fill('الدجاج المشوي');
    expect(await rowNames(page)).toEqual([AR_LONG]);
    await search(page).fill('(.*)[\\');
    await expect(navRows(page)).toHaveCount(0);
    await search(page).fill('x'.repeat(300));
    await expect(navRows(page)).toHaveCount(0);
    await expect(search(page)).toHaveValue('x'.repeat(100));
  });

  test('a rename saved in this editor shows in the navigator at once (the list is the editor\'s own copy of the current product)', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await page.locator('#product-name').fill('Spicy Chicken Deluxe');
    await h.saveButton(page).click();
    await expect(page.getByTestId('product-save-state')).toHaveText('');
    await open(page);
    await expect(rowOf(page, 'Spicy Chicken Deluxe')).toHaveAttribute('aria-current', 'true');
    await expect(panel(page).getByText('Spicy Chicken Burger', { exact: true })).toHaveCount(0);
  });
});

/* ------------------------------------------------------------- long names */

for (const [name, viewport] of [['1024', { width: 1024, height: 768 }], ['1365', DESKTOP[0][1]]]) {
  for (const [locale, dir] of LOCALES) {
    test(`long Latin, unbroken and Arabic names stay inside the panel at ${name}px ${locale.toUpperCase()} ${dir.toUpperCase()}`, async ({ page, context }) => {
      await page.setViewportSize(viewport);
      await h.openEditor(page, context, MINT, { locale, before: richCatalogue });
      const closed = await layout(page);
      await open(page);
      await expect(rowOf(page, LONG_NAME.slice(0, 20))).toBeVisible();
      const overflow = await panel(page).evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        return [...el.querySelectorAll('[data-nav-row]')].map((row) => {
          const r = row.getBoundingClientRect();
          const label = row.querySelector('[data-nav-name]');
          return { outside: r.left < bounds.left - 0.5 || r.right > bounds.right + 0.5, clipped: label.scrollWidth > label.clientWidth + 1, rowScroll: row.scrollWidth > row.clientWidth + 1 };
        });
      });
      expect(overflow.some((item) => item.outside || item.rowScroll), 'no row overflows the panel').toBe(false);
      expect(overflow.some((item) => item.clipped), 'no label overflows horizontally (long names wrap or clamp)').toBe(false);
      const listScroll = await panel(page).getByRole('group', { name: msg(locale, 'product.navigator.listLabel') }).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(listScroll, 'no horizontal scrolling in the list').toBe(false);
      expect(await h.noOverflow(page)).toBe(true);
      expect((await layout(page)).editor).toBe(closed.editor);
      // The full name stays available for a hover and for assistive technology.
      await expect(rowOf(page, LONG_NAME.slice(0, 20)).locator('[data-nav-name]')).toHaveAttribute('title', LONG_NAME);
      await h.shot(page, `navigator-long-names-${locale}-${name}`);
    });
  }
}

/* ------------------------------------------------------------- navigation, URL context, Back / Forward */

test.describe('navigation uses the real product routes and keeps the URL context', () => {
  test.use({ viewport: { width: 1365, height: 768 } });
  const CONTEXT = `?menu=${ID.menuMain}&category=all&q=burger&status=ACTIVE&availability=AVAILABLE`;

  test('rows and previous / next are links to /menu/products/[id] that carry the Menu context', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY, { query: `${CONTEXT}` });
    await open(page);
    const hrefs = await navRows(page).evaluateAll((els) => els.map((el) => el.getAttribute('href')));
    const expected = (id, categoryId) => `${productPath(id)}?categoryId=${categoryId}&menu=${ID.menuMain}&category=all&q=burger&status=ACTIVE&availability=AVAILABLE`;
    expect(hrefs).toEqual([
      expected(CLASSIC, ID.catBurgers), null, expected(VEGGIE, ID.catBurgers), expected(SMASH, ID.catBurgers),
      expected(MINT, ID.catDrinks), expected(pid(6), ID.catDrinks), expected(pid(7), ID.catDrinks),
    ]);
    await expect(prevLink(page)).toHaveAttribute('href', expected(CLASSIC, ID.catBurgers));
    await expect(nextLink(page)).toHaveAttribute('href', expected(VEGGIE, ID.catBurgers));
  });

  test('choosing a product opens it on its own route with the context intact; Back and Forward walk the history; the panel is collapsed again', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY, { query: CONTEXT });
    await open(page);
    await rowOf(page, 'Cola').click();
    await expect(heading(page)).toContainText('Cola');
    expect(pathOf(page)).toBe(productPath(pid(6)));
    expect(queryOf(page)).toMatchObject({ menu: ID.menuMain, category: 'all', q: 'burger', status: 'ACTIVE', availability: 'AVAILABLE', categoryId: ID.catDrinks });
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(panel(page)).toHaveCount(0);
    // The Back to Menu link of the new product returns to the context the user came from.
    await expect(page.getByRole('link', { name: msg('en', 'product.backToMenu') })).toHaveAttribute('href', `${h.PAGE}?menu=${ID.menuMain}&category=all&q=burger&status=ACTIVE&availability=AVAILABLE`);
    await page.goBack();
    await expect(heading(page)).toContainText('Spicy Chicken Burger');
    expect(pathOf(page)).toBe(productPath(SPICY));
    await page.goForward();
    await expect(heading(page)).toContainText('Cola');
    expect(pathOf(page)).toBe(productPath(pid(6)));
    expect(stub.writes(), 'navigating writes nothing').toHaveLength(0);
  });

  test('previous and next move within the Category, show the position, and are disabled at the ends', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await expect(page.locator('[data-product-nav-position]')).toHaveText('2/4');
    await expect(prevLink(page)).toHaveAttribute('aria-label', msg('en', 'product.navigator.previous', { name: 'Classic Burger' }));
    await expect(nextLink(page)).toHaveAttribute('aria-label', msg('en', 'product.navigator.next', { name: 'Veggie Burger' }));
    await prevLink(page).click();
    await expect(heading(page)).toContainText('Classic Burger');
    await expect(page.locator('[data-product-nav-position]')).toHaveText('1/4');
    await expect(prevLink(page)).toBeDisabled();
    await expect(prevLink(page)).toHaveAttribute('aria-label', msg('en', 'product.navigator.noPrevious', { category: 'Burgers' }));
    await nextLink(page).click();
    await expect(heading(page)).toContainText('Spicy Chicken Burger');
    await page.goto(`${productPath(SMASH)}`);
    await expect(nextLink(page)).toBeDisabled();
    await expect(nextLink(page)).toHaveAttribute('aria-label', msg('en', 'product.navigator.noNext', { category: 'Burgers' }));
    // The first Drinks product has no previous (the walk never leaves its Category).
    await page.goto(productPath(MINT));
    await expect(prevLink(page)).toBeDisabled();
  });

  test('a deep link to a product opens it with the navigator available and no context needed', async ({ page, context }) => {
    await h.openEditor(page, context, pid(6));
    await expect(trigger(page)).toBeVisible();
    await open(page);
    await expect(rowOf(page, 'Cola')).toHaveAttribute('aria-current', 'true');
    // Without a context the rows still carry the product's own Category, like the Menu list's edit links.
    expect(await rowOf(page, 'Iced Coffee').getAttribute('href')).toBe(`${productPath(pid(7))}?categoryId=${ID.catDrinks}`);
  });

  test('choosing the current product only closes the panel (no navigation, no prompt)', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await page.locator('#product-name').fill('Unsaved rename');
    let prompts = 0;
    page.on('dialog', (dialog) => { prompts += 1; void dialog.dismiss(); });
    await open(page);
    await navRows(page).and(page.locator('[aria-current]')).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    expect(prompts).toBe(0);
    expect(pathOf(page)).toBe(productPath(SPICY));
    await expect(page.locator('#product-name')).toHaveValue('Unsaved rename');
  });
});

/* ------------------------------------------------------------- unsaved-change protection */

test.describe('every navigation path respects the unsaved-change guard', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  const LEAVE = msg('en', 'product.leaveConfirm');

  /** Runs `action`, answers the one expected confirm with `answer`, and returns the dialog messages seen. */
  async function withConfirm(page, answer, action) {
    const seen = [];
    const handler = async (dialog) => { seen.push({ type: dialog.type(), message: dialog.message() }); await (answer === 'accept' ? dialog.accept() : dialog.dismiss()); };
    page.on('dialog', handler);
    try { await action(); await page.waitForTimeout(400); } finally { page.off('dialog', handler); }
    return seen;
  }

  const dirty = async (page) => {
    await page.locator('#product-name').fill('Edited but not saved');
    await expect(page.getByTestId('product-save-state')).toContainText(msg('en', 'product.unsaved.header'));
  };

  const paths = [
    ['a row click', async (page) => { await open(page); await rowOf(page, 'Cola').click(); }, pid(6)],
    ['the previous button', async (page) => { await prevLink(page).click(); }, CLASSIC],
    ['the next button', async (page) => { await nextLink(page).click(); }, VEGGIE],
    ['Enter on a row (keyboard)', async (page) => { await open(page); await rowOf(page, 'Iced Coffee').focus(); await page.keyboard.press('Enter'); }, pid(7)],
    ['the Back to Menu link', async (page) => { await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click(); }, null],
  ];

  for (const [label, act, target] of paths) {
    test(`${label}: declined, nothing moves and nothing typed is lost; accepted, it navigates; no write is sent`, async ({ page, context }) => {
      const stub = await h.openEditor(page, context, SPICY);
      await dirty(page);
      const declined = await withConfirm(page, 'dismiss', () => act(page));
      expect(declined).toEqual([{ type: 'confirm', message: LEAVE }]);
      expect(pathOf(page)).toBe(productPath(SPICY));
      await expect(page.locator('#product-name')).toHaveValue('Edited but not saved');
      await expect(page.getByTestId('product-save-state')).toContainText(msg('en', 'product.unsaved.header'));
      if (label.includes('row') || label.includes('Enter')) await expect(panel(page)).toBeVisible(); // still open: the user can pick again
      const accepted = await withConfirm(page, 'accept', () => (label.includes('row') || label.includes('Enter')) ? (label.includes('Enter') ? rowOf(page, 'Iced Coffee').focus().then(() => page.keyboard.press('Enter')) : rowOf(page, 'Cola').click()) : act(page));
      expect(accepted).toEqual([{ type: 'confirm', message: LEAVE }]);
      if (target) await expect(page).toHaveURL(new RegExp(`${target}`));
      else await expect(page).toHaveURL(new RegExp(`${h.PAGE}(\\?|$)`));
      expect(stub.writes(), 'leaving never saves').toHaveLength(0);
    });
  }

  test('with nothing unsaved there is no prompt on any path', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    const seen = await withConfirm(page, 'dismiss', async () => {
      await nextLink(page).click();
      await expect(heading(page)).toContainText('Veggie Burger');
      await open(page);
      await rowOf(page, 'Cola').click();
      await expect(heading(page)).toContainText('Cola');
      await prevLink(page).click();
      await expect(heading(page)).toContainText('Mint Lemonade');
    });
    expect(seen).toEqual([]);
  });

  test('an unsaved change that was saved clears the guard: the next navigation is not prompted', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await dirty(page);
    await h.saveButton(page).click();
    await expect(page.getByTestId('product-save-state')).toHaveText('');
    const seen = await withConfirm(page, 'dismiss', async () => { await nextLink(page).click(); await expect(heading(page)).toContainText('Veggie Burger'); });
    expect(seen).toEqual([]);
  });

  test('a save that is still running also asks before leaving (and is not abandoned)', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    await dirty(page);
    const rule = stub.hold('PATCH', new RegExp(`/products/${SPICY}$`));
    await h.saveButton(page).click();
    await expect(page.getByRole('button', { name: msg('en', 'common.saving') })).toBeVisible();
    const seen = await withConfirm(page, 'dismiss', async () => { await open(page); await rowOf(page, 'Cola').click(); });
    expect(seen).toEqual([{ type: 'confirm', message: LEAVE }]);
    expect(pathOf(page)).toBe(productPath(SPICY));
    rule.release();
    await expect(page.getByTestId('product-save-state')).toHaveText('');
  });

  test('typing in the navigator search never Saves the editor: Enter moves to the results and sends no write', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    await dirty(page);
    await open(page);
    await search(page).fill('cola');
    await page.keyboard.press('Enter');
    await expect(navRows(page).first()).toBeFocused();
    expect(stub.writes()).toHaveLength(0);
    await expect(page.getByTestId('product-save-state')).toContainText(msg('en', 'product.unsaved.header'));
  });

  test('a unsaved edit survives opening, filtering and closing the navigator untouched', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await dirty(page);
    await open(page);
    await search(page).fill('mint');
    await categorySelect(page).selectOption({ label: 'Drinks (3)' });
    await page.keyboard.press('Escape');
    await expect(page.locator('#product-name')).toHaveValue('Edited but not saved');
    await expect(page.getByTestId('product-save-state')).toContainText(msg('en', 'product.unsaved.header'));
  });
});

/* ------------------------------------------------------------- loading, failed and late reads */

test.describe('loading, failed and late catalogue reads', () => {
  test.use({ viewport: { width: 1365, height: 768 } });
  const PRODUCTS_READ = /\/products$/;

  test('while the destination page loads its catalogue the editor shows its own loading state, then the navigator is back, collapsed', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    const rule = stub.hold('GET', PRODUCTS_READ);
    await nextLink(page).click();
    await expect(page.getByText(msg('en', 'product.loading'))).toBeVisible();
    await expect(trigger(page)).toHaveCount(0);
    rule.release();
    await expect(heading(page)).toContainText('Veggie Burger');
    await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('a catalogue read that fails shows the editor\'s own error with Retry (no navigator without a catalogue); Retry brings it back', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    stub.fail('GET', PRODUCTS_READ); // every read fails until the rule is cleared (the dev server reads twice per page load)
    await open(page);
    await rowOf(page, 'Cola').click();
    await expect(h.alerts(page).first()).toBeVisible();
    await expect(trigger(page)).toHaveCount(0);
    await expect(prevLink(page)).toHaveCount(0);
    stub.clearRules();
    await page.getByRole('button', { name: msg('en', 'common.retry') }).click();
    await expect(heading(page)).toContainText('Cola');
    await expect(trigger(page)).toBeVisible();
    expect(pathOf(page)).toBe(productPath(pid(6)));
  });

  test('a product deleted meanwhile: opening it from a stale list shows the editor\'s not-found state with a way back', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    stub.state.products = stub.state.products.filter((candidate) => candidate.id !== pid(6));
    await open(page);
    await rowOf(page, 'Cola').click();
    await expect(page.getByText(msg('en', 'product.notFound'))).toBeVisible();
    await expect(page.getByRole('link', { name: msg('en', 'product.backToMenu') })).toBeVisible();
    await expect(trigger(page)).toHaveCount(0);
  });

  test('a late catalogue answer of a page the user already left never changes the page on screen', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, SPICY);
    const late = stub.delayResponse('GET', PRODUCTS_READ);
    await nextLink(page).click();
    await expect(page).toHaveURL(new RegExp(`${VEGGIE}`));
    await expect(page.getByText(msg('en', 'product.loading'))).toBeVisible();
    // The user gives up waiting and goes to the Menu workspace (its own list reads a different URL).
    await page.locator('header nav a[href$="/menu"]').click();
    await h.rows(page).first().waitFor();
    late.release();
    await page.waitForTimeout(800);
    expect(pathOf(page)).toBe(h.PAGE);
    await expect(h.rows(page).first()).toBeVisible();
    // (Next's own route announcer is an alert outside <main> that carries the page title after a client navigation.)
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  });

  test('a slow route change keeps the panel open and says which product is opening; the latest choice wins', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route((url) => url.searchParams.has('_rsc'), async (route) => { await gate; await route.continue(); });
    await open(page);
    await rowOf(page, 'Cola').click();
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.opening', { name: 'Cola' }));
    await expect(panel(page).getByRole('group', { name: msg('en', 'product.navigator.listLabel') })).toHaveAttribute('aria-busy', 'true');
    await rowOf(page, 'Mint Lemonade').click();
    await expect(panel(page).getByRole('status')).toHaveText(msg('en', 'product.navigator.opening', { name: 'Mint Lemonade' }));
    release();
    await expect(heading(page)).toContainText('Mint Lemonade');
  });
});

/* ------------------------------------------------------------- keyboard and focus */

test.describe('keyboard and focus', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the keyboard opens it, focus lands in the search box, arrows / Home / End move through the rows, Tab order is sensible', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await trigger(page).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    await expect(search(page)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    // Focus enters the list at the current product.
    await expect(rowOf(page, 'Spicy Chicken Burger')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rowOf(page, 'Veggie Burger')).toBeFocused();
    await page.keyboard.press('End');
    await expect(rowOf(page, 'Iced Coffee')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rowOf(page, 'Iced Coffee')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(rowOf(page, 'Classic Burger')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(search(page)).toBeFocused();
    // One row is in the Tab order (roving): search -> Category -> that row.
    expect(await navRows(page).evaluateAll((els) => els.filter((el) => el.tabIndex === 0).length)).toBe(1);
    await page.keyboard.press('Tab');
    await expect(categorySelect(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(rowOf(page, 'Classic Burger')).toBeFocused();
    await h.shot(page, 'pr2-navigator-keyboard-en-1440');
  });

  test('Enter on a focused row opens that product', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await trigger(page).press('Enter');
    await search(page).press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(rowOf(page, 'Double Smash')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toContainText('Double Smash');
  });

  test('Escape closes from the search box, from a row and from the Category filter, and returns focus to the Products button', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await open(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await open(page);
    await categorySelect(page).focus();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
  });

  test('Escape does not discard unsaved work or text typed in the editor', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await page.locator('#product-name').fill('Typed');
    await open(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#product-name')).toHaveValue('Typed');
  });

  test('the close button, a press outside, and Tab out close it; the button toggles', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await panel(page).getByRole('button', { name: msg('en', 'common.close') }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect(trigger(page)).toBeFocused();
    await open(page);
    await page.locator('#product-section-pricing').click({ position: { x: 10, y: 10 } });
    await expect(panel(page)).toHaveCount(0);
    await open(page);
    await trigger(page).click();
    await expect(panel(page)).toHaveCount(0);
    await open(page);
    await search(page).focus();
    await page.keyboard.press('Shift+Tab'); // the panel's own close button
    await expect(panel(page).getByRole('button', { name: msg('en', 'common.close') })).toBeFocused();
    await page.keyboard.press('Shift+Tab'); // the Products button: still inside the navigator
    await expect(trigger(page)).toBeFocused();
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press('Shift+Tab'); // out of it, to Back to Menu: the panel closes
    await expect(page.getByRole('link', { name: msg('en', 'product.backToMenu') })).toBeFocused();
    await expect(panel(page)).toHaveCount(0);
    // Tabbing forward out of the last control closes it too.
    await open(page);
    await nextLink(page).focus();
    await page.keyboard.press('Tab');
    await expect(panel(page)).toHaveCount(0);
  });

  test('the controls have names for assistive technology and the status line is a polite live region', async ({ page, context }) => {
    await h.openEditor(page, context, SPICY);
    await open(page);
    await expect(panel(page).getByRole('status')).toHaveAttribute('aria-live', 'polite');
    await expect(panel(page).getByRole('group', { name: msg('en', 'product.navigator.listLabel') })).toBeVisible();
    await expect(panel(page)).toHaveAccessibleDescription(msg('en', 'product.navigator.help'));
    await expect(page.getByRole('group', { name: msg('en', 'product.navigator.group') })).toBeVisible();
    await expect(trigger(page)).toHaveAccessibleName(msg('en', 'product.navigator.open'));
  });
});

/* ------------------------------------------------------------- Arabic RTL and English LTR */

for (const [name, viewport] of DESKTOP) {
  test(`Arabic RTL at ${name}px: the Staff UI language, direction, placement, arrows and keyboard mirror`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    await h.openEditor(page, context, SPICY, { locale: 'ar', before: richCatalogue });
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
    await expect(trigger(page)).toHaveText(msg('ar', 'product.navigator.open'));
    await open(page);
    await expect(panel(page)).toContainText(msg('ar', 'product.navigator.title'));
    // Anchored to the inline start of the header: the right edge in Arabic.
    const geo = await page.evaluate(() => {
      const header = document.querySelector('form').firstElementChild.getBoundingClientRect();
      const panelBox = document.querySelector('[data-product-navigator-panel]').getBoundingClientRect();
      return { headerRight: header.right, headerLeft: header.left, panelRight: panelBox.right, panelLeft: panelBox.left, dir: getComputedStyle(document.querySelector('[data-product-navigator-panel]')).direction };
    });
    expect(geo.dir).toBe('rtl');
    expect(Math.abs(geo.headerRight - 16 - geo.panelRight), 'right-aligned, 1rem in from the header edge').toBeLessThanOrEqual(1);
    expect(geo.panelLeft).toBeGreaterThanOrEqual(geo.headerLeft);
    await expect(rowOf(page, 'Spicy Chicken Burger')).toContainText(msg('ar', 'product.navigator.current'));
    await expect(categorySelect(page, 'ar').locator('option').first()).toHaveText(msg('ar', 'product.navigator.allCategories'));
    await expect(panel(page).getByRole('status')).toHaveText(msg('ar', 'product.navigator.count', { shown: 11, total: 11 }));
    await search(page, 'ar').fill('ساندوتش');
    expect(await rowNames(page)).toEqual(['شاورما دجاج']);
    await search(page, 'ar').fill('');
    // Previous is on the right in RTL and its chevron points right (toward the start).
    const order = await page.evaluate(() => {
      const previous = document.querySelector('[data-product-nav="previous"]').getBoundingClientRect();
      const next = document.querySelector('[data-product-nav="next"]').getBoundingClientRect();
      return previous.left > next.left;
    });
    expect(order).toBe(true);
    expect(await rotate(page, 'previous'), 'previous points right (toward the start) in Arabic').toBe('180deg');
    expect(await rotate(page, 'next'), 'next points left in Arabic').toBe('0deg');
    await page.keyboard.press('Escape');
    await expect(trigger(page)).toBeFocused();
    await open(page);
    await h.shot(page, `pr2-navigator-open-ar-${name}-final`);
    expect(await h.noOverflow(page)).toBe(true);
  });

  test(`English LTR at ${name}px: the panel is anchored to the left edge of the header`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    await h.openEditor(page, context, SPICY);
    await open(page);
    const geo = await page.evaluate(() => {
      const header = document.querySelector('form').firstElementChild.getBoundingClientRect();
      const panelBox = document.querySelector('[data-product-navigator-panel]').getBoundingClientRect();
      return { delta: panelBox.left - header.left };
    });
    expect(Math.abs(geo.delta - 16)).toBeLessThanOrEqual(1);
    expect(await rotate(page, 'previous'), 'previous points left').toBe('0deg');
    expect(await rotate(page, 'next'), 'next points right').toBe('180deg');
  });
}

/* ------------------------------------------------------------- section jumps follow the measured header */

for (const [name, viewport] of [...DESKTOP, ['1024', { width: 1024, height: 768 }]]) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`section jumps at ${name}px ${locale.toUpperCase()} ${dir.toUpperCase()}`, () => {
      test.use({ viewport });

      const SECTIONS = ['basics', 'pricing', 'sizes', 'visibility', 'addons', 'suggestions'];
      const settle = async (page) => {
        let last = -1;
        for (let i = 0; i < 40; i += 1) {
          const y = await page.evaluate(() => window.scrollY);
          if (y === last) return;
          last = y;
          await page.waitForTimeout(100);
        }
      };
      const gap = (page, id) => page.evaluate((sectionId) => {
        const header = document.querySelector('form').firstElementChild.getBoundingClientRect();
        const section = document.getElementById(`product-section-${sectionId}`).getBoundingClientRect();
        return { header: header.bottom, section: section.top, gap: section.top - header.bottom, headerHeight: header.height };
      }, id);

      test('each section pill puts the section just below the sticky header, never under it', async ({ page, context }) => {
        await h.openEditor(page, context, SPICY, { locale });
        await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
        for (const id of SECTIONS) {
          const pill = page.locator('form nav button').nth(SECTIONS.indexOf(id));
          await pill.click();
          await settle(page);
          const g = await gap(page, id);
          // The page may be too short to scroll the last sections all the way up: then the section is lower, never higher.
          expect(g.gap, `${id}: not under the header`).toBeGreaterThanOrEqual(11.5);
          if (id !== 'suggestions' && id !== 'addons') expect(g.gap, `${id}: 0.75rem below the header`).toBeLessThanOrEqual(12.5);
        }
      });

      test('a taller header (more lines) moves the jump target down with it: the offset is the measured height', async ({ page, context }) => {
        await h.openEditor(page, context, SPICY, { locale });
        await page.addStyleTag({ content: 'form > div:first-child nav { padding-bottom: 46px; }' });
        await page.waitForFunction(() => Number.parseInt(document.querySelector('form').style.getPropertyValue('--product-header-h'), 10) >= 190);
        for (const id of ['sizes', 'visibility']) {
          await page.locator('form nav button').nth(SECTIONS.indexOf(id)).click();
          await settle(page);
          const g = await gap(page, id);
          expect(g.headerHeight).toBeGreaterThanOrEqual(190);
          expect(g.gap, `${id}: the taller header does not cover the section`).toBeGreaterThanOrEqual(11.5);
          expect(g.gap).toBeLessThanOrEqual(12.5);
        }
        await h.shot(page, `pr2-section-jump-tall-header-${locale}-${name}`);
      });
    });
  }
}

test('the in-page "Edit sizes" link lands below the header as well', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await h.openEditor(page, context, pid(7));
  await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
  await page.getByRole('link', { name: msg('en', 'product.editSizes') }).click();
  await page.waitForTimeout(500);
  const gap = await page.evaluate(() => document.getElementById('product-section-sizes').getBoundingClientRect().top - document.querySelector('form').firstElementChild.getBoundingClientRect().bottom);
  expect(gap).toBeGreaterThanOrEqual(11.5);
});
