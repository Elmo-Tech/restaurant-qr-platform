/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-4 (Menu context in the URL) browser regressions, on the menu-m0 harness.
 *
 * Contract under test (`lib/menu/menu-context-url.ts`, `docs/03-ui-ux/wayta-approved/evidence/menu-6a-4/`):
 *   /menu?menu=<id>&category=<id|all>&q=<text>&status=<ACTIVE|INACTIVE>&availability=<AVAILABLE|SOLD_OUT>
 *   - the list mirrors its state into the address bar with `replaceState` (no history entries, no navigation, no request);
 *   - every link to the Product editor carries the context, and the editor's Back link and the post-create landing return to it;
 *   - every value is an entry hint: malformed, repeated, unknown, deleted or mismatched values are ignored;
 *   - a different Menu or Category resets the search and filters (the 6A-3 category-keyed reset is unchanged).
 * The stub is UI evidence only, not Backend evidence.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);
const search = (page) => new URL(page.url()).search;
/** The URL mirror is debounced: wait until it shows `expected` (a subset of the parameters; `undefined` = absent). */
const urlHas = (page, expected) =>
  expect.poll(() => {
    const actual = params(page);
    return Object.fromEntries(Object.keys(expected).map((key) => [key, actual[key]]));
  }).toEqual(expected);

const back = (page, locale = 'en') => page.getByRole('link', { name: msg(locale, 'product.backToMenu') });
const strip = (page) => page.getByTestId('daily-operations-strip');
const soldOutChip = (page, count, locale = 'en') => strip(page).getByRole('button', { name: msg(locale, 'menu.ops.soldOut', { count }) });
const hiddenChip = (page, count, locale = 'en') => strip(page).getByRole('button', { name: msg(locale, 'menu.ops.hidden', { count }) });
const addProduct = (page) => page.getByRole('link', { name: msg('en', 'menu.products.add') }).first();
const menuSelect = (page) => page.getByRole('combobox', { name: msg('en', 'menu.menus.label') });
const productListReads = (stub) => stub.reads(/\/products\?categoryId=/);
const answerDialogs = (page, accept) => {
  const messages = [];
  page.on('dialog', (dialog) => { messages.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
  return messages;
};

const ALL_NAMES = ['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash', 'Mint Lemonade', 'Cola', 'Iced Coffee'];
const BURGER_NAMES = ['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash'];
const DRINK_NAMES = ['Mint Lemonade', 'Cola', 'Iced Coffee'];
const GONE_CATEGORY = 'bbbbbbbb-0000-4000-8000-0000000000ff';
const GONE_MENU = 'aaaaaaaa-0000-4000-8000-0000000000ff';

// Default catalogue, Main menu: Burgers = Classic, Spicy, Veggie (INACTIVE), Double Smash (SOLD_OUT); Drinks = Mint, Cola, Iced Coffee.

test.describe('the URL mirrors the list', () => {
  test('without parameters the workspace opens exactly as before; the URL then names what is on screen, with no request of its own', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    expect(await h.rowNames(page)).toEqual(ALL_NAMES);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(menuSelect(page)).toHaveValue(ID.menuMain);
    await expect(h.searchBox(page)).toHaveValue('');
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    // Defaults are never written; the selection is.
    await urlHas(page, { menu: ID.menuMain, category: 'all', q: undefined, status: undefined, availability: undefined });
    // Writing the URL costs nothing: no request, no write, no new history entry.
    const calls = stub.state.calls.length;
    await page.waitForTimeout(600);
    expect(stub.state.calls.length).toBe(calls);
    expect(stub.writes()).toHaveLength(0);
  });

  test('menu, category, search and both filters are written as the user works, with replace semantics (no history entries)', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const history = await page.evaluate(() => window.history.length);

    await h.categoryButton(page, 'Burgers').click();
    await urlHas(page, { menu: ID.menuMain, category: ID.catBurgers });
    await h.searchBox(page).fill('burger');
    await h.statusFilter(page).selectOption('ACTIVE');
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await urlHas(page, { menu: ID.menuMain, category: ID.catBurgers, q: 'burger', status: 'ACTIVE', availability: 'AVAILABLE' });

    await menuSelect(page).selectOption(ID.menuBrunch);
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await urlHas(page, { menu: ID.menuBrunch, category: 'all', q: undefined, status: undefined, availability: undefined });

    expect(await page.evaluate(() => window.history.length)).toBe(history);
    expect(stub.writes()).toHaveLength(0);
  });

  test('clearing a filter removes its parameter instead of writing the default', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.statusFilter(page).selectOption('INACTIVE');
    await urlHas(page, { status: 'INACTIVE' });
    await h.statusFilter(page).selectOption('ALL');
    await urlHas(page, { status: undefined });
    expect(search(page)).not.toContain('status');
    await h.searchBox(page).fill('cola');
    await urlHas(page, { q: 'cola' });
    await h.searchBox(page).fill('   ');
    await urlHas(page, { q: undefined });
  });

  test('typing is debounced into the URL and sends no request; the list filters at once', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await page.waitForTimeout(400);
    const calls = stub.state.calls.length;
    await h.searchBox(page).pressSequentially('mint lemon', { delay: 20 });
    expect(await h.rowNames(page)).toEqual(['Mint Lemonade']);
    await urlHas(page, { q: 'mint lemon' });
    expect(stub.state.calls.length).toBe(calls);
  });

  test('the Daily Operations Strip chips are written like any other filter and read back as pressed', async ({ page, context }) => {
    await h.openMenu(page, context);
    await soldOutChip(page, 1).click();
    await urlHas(page, { availability: 'SOLD_OUT', status: undefined });
    await hiddenChip(page, 1).click(); // replaces the other filter, exactly as in 6A-3
    await urlHas(page, { status: 'INACTIVE', availability: undefined });
    await hiddenChip(page, 1).click();
    await urlHas(page, { status: undefined, availability: undefined });
  });
});

test.describe('reload and direct URL restoration', () => {
  test('a reload restores menu, category, search and both filters', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await h.searchBox(page).fill('burger');
    await h.statusFilter(page).selectOption('ACTIVE');
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await urlHas(page, { category: ID.catBurgers, q: 'burger', status: 'ACTIVE', availability: 'AVAILABLE' });
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger']);

    await page.reload();
    await h.rows(page).first().waitFor();
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.searchBox(page)).toHaveValue('burger');
    await expect(h.statusFilter(page)).toHaveValue('ACTIVE');
    await expect(h.availabilityFilter(page)).toHaveValue('AVAILABLE');
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger']);
  });

  test('a pasted URL restores a non-primary menu in its All products view', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menu=${ID.menuBrunch}&category=all`, wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await expect(menuSelect(page)).toHaveValue(ID.menuBrunch);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(h.categoryButton(page, 'Brunch Plates')).toBeVisible();
  });

  test('a pasted URL restores a category with its filters, fetching only that category (not the others)', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, {
      query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&q=smash&availability=SOLD_OUT`, wait: 'none',
    });
    await expect.poll(() => h.rowNames(page)).toEqual(['Double Smash']);
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.searchBox(page)).toHaveValue('smash');
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    // Restoring never fetched another scope (the Drinks list, the Brunch menu's categories).
    expect(productListReads(stub).filter((call) => !call.query.includes(ID.catBurgers))).toHaveLength(0);
    expect(stub.reads(new RegExp(`categories\\?menuId=${ID.menuBrunch}`))).toHaveLength(0);
  });

  for (const [resource, endpoint] of [['menus', /\/menus$/], ['categories', /\/categories$/]]) {
    test(`initial ${resource} failure and retry preserve the requested selection and filters`, async ({ page, context }) => {
      const expected = { menu: ID.menuBrunch, category: ID.catBrunch, q: 'shak', status: 'ACTIVE', availability: 'AVAILABLE' };
      const query = `?${new URLSearchParams(expected)}`;
      const stub = await h.openMenu(page, context, {
        query, wait: 'none', before: (api) => api.fail('GET', endpoint),
      });
      const retry = page.getByRole('button', { name: msg('en', 'common.retry') });
      await expect(retry).toBeVisible();
      // The debounce must not replace an unresolved hint with a default during the failure.
      await page.waitForTimeout(600);
      expect(params(page)).toMatchObject(expected);
      stub.clearRules();
      await retry.click();
      await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
      await expect(menuSelect(page)).toHaveValue(ID.menuBrunch);
      await expect(h.categoryButton(page, 'Brunch Plates')).toHaveAttribute('aria-current', 'true');
      await expect(h.searchBox(page)).toHaveValue('shak');
      await expect(h.statusFilter(page)).toHaveValue('ACTIVE');
      await expect(h.availabilityFilter(page)).toHaveValue('AVAILABLE');
      await urlHas(page, expected);
    });
  }

  test('a 100-character search survives the URL, editor Back and reload', async ({ page, context }) => {
    const value = 'a&ب '.repeat(25).trimEnd() + 'z';
    expect(value).toHaveLength(100);
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Drinks').click();
    await h.searchBox(page).fill(`${value}extra`);
    await expect(h.searchBox(page)).toHaveValue(value);
    await urlHas(page, { menu: ID.menuMain, category: ID.catDrinks, q: value });
    await addProduct(page).click();
    await page.locator('#product-name').waitFor();
    expect(params(page)).toMatchObject({ menu: ID.menuMain, category: ID.catDrinks, q: value });
    await back(page).click();
    await expect(h.searchBox(page)).toHaveValue(value);
    await page.reload();
    await expect(h.searchBox(page)).toHaveValue(value);
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    await urlHas(page, { menu: ID.menuMain, category: ID.catDrinks, q: value });
  });

  test('filters alone restore on the default menu and category', async ({ page, context }) => {
    await h.openMenu(page, context, { query: '?status=INACTIVE', wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(['Veggie Burger']);
    await expect(h.statusFilter(page)).toHaveValue('INACTIVE');
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
  });

  test('the legacy ?menuId=&categoryId= link still restores the selection, and is rewritten to the new names', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menuId=${ID.menuMain}&categoryId=${ID.catDrinks}`, wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(DRINK_NAMES);
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    await urlHas(page, { menu: ID.menuMain, category: ID.catDrinks, menuId: undefined, categoryId: undefined });
  });

  test('unrelated query parameters are left alone by the mirror', async ({ page, context }) => {
    await h.openMenu(page, context, { query: '?utm=keep', wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
    await urlHas(page, { utm: 'keep', menu: ID.menuMain, category: 'all' });
  });
});

test.describe('invalid, deleted and mismatched identifiers fall back safely', () => {
  const FALLBACK_ALL = { names: ALL_NAMES, menu: ID.menuMain, category: 'all' };
  const cases = [
    ['a malformed menu id', `?menu=%3Cscript%3E&category=${ID.catDrinks}`, FALLBACK_ALL],
    ['an unknown menu id (its category hint is dropped with it)', `?menu=${GONE_MENU}&category=${ID.catDrinks}`, FALLBACK_ALL],
    ['a malformed category id', `?menu=${ID.menuMain}&category=%3C%2F%3E`, FALLBACK_ALL],
    ['a deleted category', `?menu=${ID.menuMain}&category=${GONE_CATEGORY}`, FALLBACK_ALL],
    ['a category of another menu (an incompatible pair)', `?menu=${ID.menuMain}&category=${ID.catBrunch}`, FALLBACK_ALL],
    ['a repeated menu parameter', `?menu=${ID.menuBrunch}&menu=${ID.menuMain}&category=${ID.catDrinks}`, FALLBACK_ALL],
    ['a category without a menu', `?category=${ID.catDrinks}`, FALLBACK_ALL],
    ['an upper-case ALL (only `all` is the All view; anything else is an unknown id)', `?menu=${ID.menuMain}&category=ALL`, FALLBACK_ALL],
  ];
  for (const [title, query, expected] of cases) {
    test(`${title}: default selection, no error, and the URL is corrected`, async ({ page, context }) => {
      await h.openMenu(page, context, { query, wait: 'none' });
      await expect.poll(() => h.rowNames(page)).toEqual(expected.names);
      await expect(menuSelect(page)).toHaveValue(expected.menu);
      await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
      await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
      await urlHas(page, { menu: expected.menu, category: expected.category });
    });
  }

  test('a valid menu with a category of ANOTHER menu opens that menu on All products, never the other menu', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menu=${ID.menuBrunch}&category=${ID.catBurgers}`, wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await expect(menuSelect(page)).toHaveValue(ID.menuBrunch);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await urlHas(page, { menu: ID.menuBrunch, category: 'all' });
  });

  test('unknown filter values, a repeated filter and control characters are ignored; valid parts of the same URL still apply', async ({ page, context }) => {
    await h.openMenu(page, context, {
      query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&status=active&availability=sold_out&q=%0Aburger%00`, wait: 'none',
    });
    await expect.poll(() => h.rowNames(page)).toEqual(BURGER_NAMES.filter((name) => /Burger/.test(name)));
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await expect(h.searchBox(page)).toHaveValue('burger');
    await urlHas(page, { status: undefined, availability: undefined, q: 'burger' });

    await page.goto(`${h.PAGE}?status=ACTIVE&status=INACTIVE&availability=SOLD_OUT`);
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await expect(h.statusFilter(page)).toHaveValue('ALL'); // repeated = ambiguous = ignored
  });

  test('a very long search is cut to 100 characters and never breaks the page', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?q=${'a'.repeat(400)}`, wait: 'none' });
    await expect(h.searchBox(page)).toHaveValue('a'.repeat(100));
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    expect(await h.noOverflow(page)).toBe(true);
  });

  test('a category deleted while the user was away falls back to All products with the filters kept, once the list is refetched', async ({ page, context }) => {
    // The URL names Drinks; by the time the page loads the category no longer exists.
    await h.openMenu(page, context, {
      query: `?menu=${ID.menuMain}&category=${ID.catDrinks}&availability=SOLD_OUT`, wait: 'none',
      before: (stub) => {
        stub.state.categories = stub.state.categories.filter((category) => category.id !== ID.catDrinks);
        stub.state.products = stub.state.products.filter((product) => product.categoryId !== ID.catDrinks);
      },
    });
    await expect.poll(() => h.rowNames(page)).toEqual(['Double Smash']);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await urlHas(page, { category: 'all', availability: 'SOLD_OUT' });
  });

  test('no menus at all: the page shows its empty state and does not write a context', async ({ page, context }) => {
    const { seedCatalogue } = require('./stub-api.cjs');
    const catalogue = seedCatalogue();
    catalogue.menus = [];
    catalogue.categories = [];
    catalogue.products = [];
    await h.openMenu(page, context, { catalogue, query: `?menu=${ID.menuMain}&category=all&q=x`, wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.menus.emptyTitle'))).toBeVisible();
    await page.waitForTimeout(500);
    expect(params(page).menu).toBe(ID.menuMain); // untouched: nothing was resolved, so nothing is claimed
  });
});

test.describe('editing from the list and returning', () => {
  test('from All products with search and filters: the editor URL carries the context and Back restores every part of it', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.searchBox(page).fill('burger');
    await h.statusFilter(page).selectOption('INACTIVE');
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    await h.editLink(page, 'Veggie Burger').click();

    await expect(page).toHaveURL(new RegExp(`/menu/products/${pid(3)}\\?`));
    expect(params(page)).toMatchObject({ categoryId: ID.catBurgers, menu: ID.menuMain, category: 'all', q: 'burger', status: 'INACTIVE' });
    expect(params(page).availability).toBeUndefined();
    await expect(page.locator('#product-name')).toHaveValue('Veggie Burger');

    await back(page).click();
    await expect(page).toHaveURL(/\/menu\?/);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true'); // All products, not the product's own category
    await expect(h.searchBox(page)).toHaveValue('burger');
    await expect(h.statusFilter(page)).toHaveValue('INACTIVE');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'true'); // the strip follows the restored filter
  });

  test('from a category: Back returns to that category and its filters, not to All products', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toEqual(BURGER_NAMES);
    await soldOutChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    await h.editLink(page, 'Double Smash').click();
    await expect(page.locator('#product-name')).toHaveValue('Double Smash');
    expect(params(page)).toMatchObject({ category: ID.catBurgers, availability: 'SOLD_OUT' });

    await back(page).click();
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
  });

  test('two category round trips in a row, each restoring its own context', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Drinks').click();
    await h.searchBox(page).fill('ice');
    await h.editLink(page, 'Iced Coffee').click();
    await expect(page.locator('#product-name')).toHaveValue('Iced Coffee');
    await back(page).click();
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    await expect(h.searchBox(page)).toHaveValue('ice');

    // Intentional navigation to another category: its list starts clean, and its own round trip carries ITS context.
    await h.categoryButton(page, 'Burgers').click();
    await expect(h.searchBox(page)).toHaveValue('');
    await h.statusFilter(page).selectOption('ACTIVE');
    await h.editLink(page, 'Classic Burger').click();
    expect(params(page)).toMatchObject({ category: ID.catBurgers, status: 'ACTIVE' });
    expect(params(page).q).toBeUndefined();
    await back(page).click();
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.statusFilter(page)).toHaveValue('ACTIVE');
    await expect(h.searchBox(page)).toHaveValue('');
  });

  test('a non-primary menu is restored by the round trip', async ({ page, context }) => {
    await h.openMenu(page, context);
    await menuSelect(page).selectOption(ID.menuBrunch);
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await h.editLink(page, 'Shakshuka').click();
    await expect(page.locator('#product-name')).toHaveValue('Shakshuka');
    await back(page).click();
    await expect(menuSelect(page)).toHaveValue(ID.menuBrunch);
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
  });

  test('the browser Back button restores the context too (the URL, not a stale server copy, is the source)', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Drinks').click();
    await h.searchBox(page).fill('cola');
    await urlHas(page, { category: ID.catDrinks, q: 'cola' });
    await h.editLink(page, 'Cola').click();
    await expect(page.locator('#product-name')).toHaveValue('Cola');
    await page.goBack();
    await expect(h.searchBox(page)).toHaveValue('cola');
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    expect(await h.rowNames(page)).toEqual(['Cola']);
  });

  test('opening a product right after typing (inside the URL debounce) still brings the latest search back on the browser Back button', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.searchBox(page).fill('cola');
    await h.editLink(page, 'Cola').click(); // well inside the 250 ms debounce: the link flushes the URL before leaving
    await expect(page.locator('#product-name')).toHaveValue('Cola');
    await page.goBack();
    await expect(h.searchBox(page)).toHaveValue('cola');
    expect(await h.rowNames(page)).toEqual(['Cola']);
  });

  test('saving in the editor keeps the context: Back after a save still returns to where the user was', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await h.statusFilter(page).selectOption('ACTIVE');
    await h.editLink(page, 'Classic Burger').click();
    await page.locator('#product-basePrice').fill('125.00');
    await h.saveButton(page).click();
    await expect.poll(() => h.saved(pid(1)).price).toBe('125.00');
    expect(stub.writes().some((call) => call.method === 'PATCH')).toBe(true);
    await expect(page).toHaveURL(new RegExp(`/menu/products/${pid(1)}\\?`));
    expect(params(page)).toMatchObject({ category: ID.catBurgers, status: 'ACTIVE' });
    await back(page).click();
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.statusFilter(page)).toHaveValue('ACTIVE');
    await expect(h.row(page, 'Classic Burger')).toContainText('125.00');
  });

  test('Arabic RTL: the same round trip', async ({ page, context }) => {
    await h.openMenu(page, context, { locale: 'ar', query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&availability=SOLD_OUT`, wait: 'none' });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect.poll(() => h.rowNames(page)).toEqual(['Double Smash']);
    await expect(soldOutChip(page, 1, 'ar')).toHaveAttribute('aria-pressed', 'true');
    await h.editLink(page, 'Double Smash', 'ar').click();
    await expect(page.locator('#product-name')).toHaveValue('Double Smash');
    expect(params(page)).toMatchObject({ category: ID.catBurgers, availability: 'SOLD_OUT' });
    await back(page, 'ar').click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(h.availabilityFilter(page, 'ar')).toHaveValue('SOLD_OUT');
    await expect(soldOutChip(page, 1, 'ar')).toHaveAttribute('aria-pressed', 'true');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    expect(await h.noOverflow(page)).toBe(true);
  });
});

test.describe('create and post-create navigation', () => {
  test('Add product from a category carries the context; the post-create landing keeps it, and Back restores the list', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Drinks').click();
    await h.searchBox(page).fill('cola');
    await addProduct(page).click();

    await page.locator('#product-name').waitFor();
    expect(params(page)).toMatchObject({ categoryId: ID.catDrinks, menu: ID.menuMain, category: ID.catDrinks, q: 'cola' });
    await expect(page.locator('#product-category')).toHaveValue(ID.catDrinks);
    await page.locator('#product-name').fill('Cola Zero');
    await page.locator('#product-basePrice').fill('32.00');
    await h.createButton(page).click();

    await expect(page).toHaveURL(/created=1/);
    expect(params(page)).toMatchObject({ menu: ID.menuMain, category: ID.catDrinks, q: 'cola', categoryId: ID.catDrinks });
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'product.createdNotice') })).toBeVisible();

    await back(page).click();
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    await expect(h.searchBox(page)).toHaveValue('cola');
    // The restored search still applies, and the new product (which matches it) is in the refetched list.
    await expect.poll(() => h.rowNames(page)).toEqual(['Cola', 'Cola Zero']);
  });

  test('Add product from All products returns to All products', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await addProduct(page).click();
    await page.locator('#product-name').waitFor();
    expect(params(page).categoryId).toBeUndefined(); // All products has no category of its own: the editor picks its default
    expect(params(page)).toMatchObject({ menu: ID.menuMain, category: 'all', availability: 'AVAILABLE' });
    await page.locator('#product-name').fill('Fries');
    await h.createButton(page).click();
    await expect(page).toHaveURL(/created=1/);
    expect(params(page)).toMatchObject({ menu: ID.menuMain, category: 'all', availability: 'AVAILABLE' });
    await back(page).click();
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(h.availabilityFilter(page)).toHaveValue('AVAILABLE');
  });

  test('a partial create (a failed translation) still lands with the context and the failure banner', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { query: `?menu=${ID.menuMain}&category=${ID.catDrinks}&q=mint`, wait: 'none' });
    await h.rows(page).first().waitFor();
    stub.fail('PUT', /\/translations\/ar$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await addProduct(page).click();
    await page.locator('#product-name').fill('Mint Tea');
    await page.getByRole('group', { name: msg('en', 'menu.content.languageLabel') }).getByRole('button', { name: /العربية/ }).click();
    await page.locator('#product-create-name-ar').fill('شاي بالنعناع');
    await h.createButton(page).click();
    await expect(page).toHaveURL(/translationError=ar/);
    expect(params(page)).toMatchObject({ menu: ID.menuMain, category: ID.catDrinks, q: 'mint' });
    expect(stub.writes().filter((call) => call.method === 'POST' && /\/products$/.test(call.path))).toHaveLength(1);
  });

  test('a direct editor link without any context keeps the earlier behaviour: Back goes to the product\'s own category', async ({ page, context }) => {
    await h.openEditor(page, context, pid(5), { query: `?categoryId=${ID.catDrinks}` });
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&category=${ID.catDrinks}$`));
    await back(page).click();
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    expect(await h.rowNames(page)).toEqual(DRINK_NAMES);
  });

  test('a direct editor link with no query at all still works', async ({ page, context }) => {
    await h.openEditor(page, context, pid(1));
    await expect(page.locator('#product-name')).toHaveValue('Classic Burger');
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&category=${ID.catBurgers}$`));
  });

  test('an unknown, deleted or mismatched context in the editor URL is dropped from the Back link; the filters survive', async ({ page, context }) => {
    await h.openEditor(page, context, pid(5), { query: `?categoryId=${ID.catDrinks}&menu=${GONE_MENU}&category=${ID.catDrinks}&q=mint&status=INACTIVE` });
    // Unknown menu: the product's own menu / category stand in; search and filters are kept.
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&category=${ID.catDrinks}&q=mint&status=INACTIVE$`));

    await page.goto(`${h.EDIT(pid(5))}?categoryId=${ID.catDrinks}&menu=${ID.menuMain}&category=${GONE_CATEGORY}&q=mint`);
    await expect(page.locator('#product-name')).toHaveValue('Mint Lemonade');
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&q=mint$`)); // menu kept, deleted category dropped

    await page.goto(`${h.EDIT(pid(5))}?menu=${ID.menuBrunch}&category=${ID.catDrinks}`);
    await expect(page.locator('#product-name')).toHaveValue('Mint Lemonade');
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuBrunch}$`)); // mismatched pair: only the menu stands
  });

  test('the editor never mistakes its own categoryId (or legacy parameters) for a return context', async ({ page, context }) => {
    await h.openEditor(page, context, pid(5), { query: `?menuId=${ID.menuBrunch}&categoryId=${ID.catBrunch}` });
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&category=${ID.catDrinks}$`));
  });

  test('when the editor cannot load the product, its Back link still carries the context', async ({ page, context }) => {
    await h.openEditor(page, context, pid(999), { wait: false, query: `?menu=${ID.menuMain}&category=all&q=zzz` });
    await expect(page.getByText(msg('en', 'product.notFound'))).toBeVisible();
    await expect(back(page)).toHaveAttribute('href', new RegExp(`menu=${ID.menuMain}&category=all&q=zzz$`));
  });
});

test.describe('unsaved-change protection (6A-1) with a context', () => {
  test('Back with unsaved edits asks first; staying keeps the edit, leaving restores the context', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await h.searchBox(page).fill('spicy');
    await h.editLink(page, 'Spicy Chicken Burger').click();
    await page.locator('#product-name').fill('Spicy Chicken Burger 2');
    const url = page.url();

    const stay = answerDialogs(page, false);
    await back(page).click();
    expect(stay).toEqual([msg('en', 'product.leaveConfirm')]);
    expect(page.url()).toBe(url);
    await expect(page.locator('#product-name')).toHaveValue('Spicy Chicken Burger 2');

    page.removeAllListeners('dialog');
    const leave = answerDialogs(page, true);
    await back(page).click();
    await expect(page).toHaveURL(/\/menu\?/);
    expect(leave).toEqual([msg('en', 'product.leaveConfirm')]);
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect(h.searchBox(page)).toHaveValue('spicy');
    expect(h.current().writes()).toHaveLength(0); // nothing was saved by leaving
  });

  test('an untouched editor leaves without a prompt', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.editLink(page, 'Cola').click();
    await expect(page.locator('#product-name')).toHaveValue('Cola');
    const dialogs = answerDialogs(page, true);
    await back(page).click();
    await expect(page).toHaveURL(/\/menu\?/);
    expect(dialogs).toHaveLength(0);
  });

  test('the post-create landing is not blocked by the guard (nothing is unsaved by then)', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menu=${ID.menuMain}&category=${ID.catDrinks}`, wait: 'none' });
    await h.rows(page).first().waitFor();
    const dialogs = answerDialogs(page, true);
    await addProduct(page).click();
    await page.locator('#product-name').fill('Lassi');
    await h.createButton(page).click();
    await expect(page).toHaveURL(/created=1/);
    expect(dialogs).toHaveLength(0);
  });
});

test.describe('category-specific filters reset on intentional navigation', () => {
  test('a different category or menu starts clean (search, status and availability, and their URL parameters); the same category does not', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await h.searchBox(page).fill('burger');
    await h.statusFilter(page).selectOption('ACTIVE');
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await urlHas(page, { q: 'burger', status: 'ACTIVE', availability: 'AVAILABLE' });

    await h.categoryButton(page, 'Burgers').click(); // the same category again: nothing is reset
    await expect(h.searchBox(page)).toHaveValue('burger');
    await expect(h.statusFilter(page)).toHaveValue('ACTIVE');

    await h.categoryButton(page, 'Drinks').click();
    await expect(h.searchBox(page)).toHaveValue('');
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await urlHas(page, { category: ID.catDrinks, q: undefined, status: undefined, availability: undefined });

    await h.statusFilter(page).selectOption('ACTIVE');
    await h.allProductsButton(page).click();
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await h.availabilityFilter(page).selectOption('SOLD_OUT');
    await menuSelect(page).selectOption(ID.menuBrunch);
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await urlHas(page, { menu: ID.menuBrunch, category: 'all', availability: undefined });
  });

  test('restored filters survive the restore itself but a later click on another category clears them', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&status=INACTIVE`, wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(['Veggie Burger']);
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toEqual(DRINK_NAMES);
    await expect(h.statusFilter(page)).toHaveValue('ALL');
  });
});

test.describe('races and locks', () => {
  test('a slow list response for the restored category never overwrites the category the user moved on to', async ({ page, context }) => {
    let parked;
    await h.openMenu(page, context, {
      query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&q=burger`, wait: 'none',
      before: (stub) => { parked = stub.hold('GET', /\/products$/); },
    });
    await expect(h.categoryButton(page, 'Drinks')).toBeVisible(); // categories are not held
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => parked.parked.length).toBeGreaterThanOrEqual(3); // counts, Burgers (restored), Drinks (clicked)
    // Answer newest first, so the restored category's OLD response reaches the browser LAST -- the order that would
    // overwrite the Drinks list if a stale response were ever applied.
    parked.parked.splice(0).reverse().forEach((run) => run());
    await expect.poll(() => h.rowNames(page)).toEqual(DRINK_NAMES);
    await page.waitForTimeout(400);
    expect(await h.rowNames(page)).toEqual(DRINK_NAMES);
    await expect(h.searchBox(page)).toHaveValue(''); // the restored search belonged to Burgers
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
    await urlHas(page, { category: ID.catDrinks, q: undefined });
  });

  test('the 6A-2 availability lock survives the URL being rewritten: still pending, confirmed once, nothing doubled', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', new RegExp(`/products/${pid(1)}/availability$`));
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeDisabled();
    await h.searchBox(page).fill('classic'); // rewrites the URL while the write is running
    await urlHas(page, { q: 'classic' });
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeDisabled();
    slow.release();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeEnabled();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).not.toBeChecked();
    expect(stub.writes().filter((call) => call.method === 'PATCH')).toHaveLength(1);
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
  });

  test('a view-only member gets the same restoration, and no editor links to carry it', async ({ page, context }) => {
    await h.openMenu(page, context, {
      permissions: ['menu.view'], query: `?menu=${ID.menuMain}&category=${ID.catBurgers}&availability=SOLD_OUT`, wait: 'none',
    });
    await expect.poll(() => h.rowNames(page)).toEqual(['Double Smash']);
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    await expect(h.editLink(page, 'Double Smash')).toHaveCount(0);
  });
});
