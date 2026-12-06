/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: product listing, category / menu context, search, filters, opening a product and
 * reordering -- the CURRENT behaviour of the real Staff Menu workspace against the stub API (see `stub-api.cjs`).
 * Read with that stub's caveat: this proves what the UI sends and shows, never what the Backend decides.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

test.describe('product list and context', () => {
  test('opens on All products of the primary menu, in category then product order, with counts', async ({ page, context }) => {
    await h.openMenu(page, context);
    await expect(page.getByRole('heading', { name: msg('en', 'menu.title') })).toBeVisible();
    // The Brunch Menu's product never leaks into the primary menu's All view.
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash', 'Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(h.allProductsButton(page)).toHaveAttribute('aria-current', 'true');
    await expect(h.allProductsButton(page)).toContainText('7');
    await expect(h.categoryButton(page, 'Burgers')).toContainText('4');
    await expect(h.categoryButton(page, 'Drinks')).toContainText('3');
    // The All view tags every row with its category.
    await expect(h.row(page, 'Mint Lemonade')).toContainText('Drinks');
    await expect(page.getByRole('combobox', { name: msg('en', 'menu.menus.label') })).toHaveValue(ID.menuMain);
  });

  test('a category lists its products with price, availability, featured and hidden state', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);

    // The Backend's decimal string is shown exactly, with the restaurant currency.
    await expect(h.row(page, 'Spicy Chicken Burger')).toContainText('95.50 EGP');
    await expect(h.row(page, 'Classic Burger')).toContainText('120.00 EGP');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.badge.featured'));
    // INACTIVE and SOLD_OUT are different facts: hidden says "Hidden from guest menu" and stays "Available"; sold out is the switch.
    await expect(h.row(page, 'Veggie Burger')).toContainText(msg('en', 'menu.products.state.hidden'));
    await expect(h.availabilitySwitch(page, 'Veggie Burger')).toHaveAttribute('aria-checked', 'true');
    await expect(h.row(page, 'Double Smash')).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(h.availabilitySwitch(page, 'Double Smash')).toHaveAttribute('aria-checked', 'false');
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.available'));
    // The other category's product is not listed.
    await expect(h.row(page, 'Mint Lemonade')).toHaveCount(0);
  });

  test('an active product discount shows the original struck through and the discounted price', async ({ page, context }) => {
    await h.openMenu(page, context);
    const cola = h.row(page, 'Cola');
    // Visible price nodes only (the list renders a second, mobile-only copy that is hidden at this width).
    await expect(cola.locator('bdi:visible')).toHaveText(['30.00 EGP', '27.00 EGP']);
    await expect(cola.locator('bdi.line-through:visible')).toHaveText('30.00 EGP');
    await expect(cola).toContainText(msg('en', 'product.discount.listBadge.ACTIVE'));
  });

  test('switching the menu replaces categories and products without leaking the previous menu', async ({ page, context }) => {
    await h.openMenu(page, context);
    await page.getByRole('combobox', { name: msg('en', 'menu.menus.label') }).selectOption(ID.menuBrunch);
    await expect.poll(() => h.rowNames(page)).toEqual(['Shakshuka']);
    await expect(h.categoryButton(page, 'Brunch Plates')).toBeVisible();
    await expect(h.categoryButton(page, 'Burgers')).toHaveCount(0);
    await expect(h.row(page, 'Classic Burger')).toHaveCount(0);
  });

  test('menu and category in the URL restore the selection the editor came from', async ({ page, context }) => {
    await h.openMenu(page, context, { query: `?menuId=${ID.menuMain}&categoryId=${ID.catDrinks}`, wait: 'none' });
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(h.categoryButton(page, 'Drinks')).toHaveAttribute('aria-current', 'true');
  });
});

test.describe('search and filters', () => {
  test('search matches name and description, ignoring case, and clears back to the full list', async ({ page, context }) => {
    await h.openMenu(page, context);
    const search = h.searchBox(page);
    await search.fill('burger');
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger']);
    await search.fill('CHILI');
    expect(await h.rowNames(page)).toEqual(['Spicy Chicken Burger']);
    await search.fill('  smash ');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    await search.fill('');
    expect(await h.rowNames(page)).toHaveLength(7);
  });

  test('search that matches nothing shows the no-match state and recovers', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.searchBox(page).fill('zzzz-no-such-dish');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    await expect(h.rows(page)).toHaveCount(0);
    await h.searchBox(page).fill('cola');
    expect(await h.rowNames(page)).toEqual(['Cola']);
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toHaveCount(0);
  });

  test('status and availability filters combine with each other and with search', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.statusFilter(page).selectOption('INACTIVE');
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    await h.statusFilter(page).selectOption('ACTIVE');
    expect(await h.rowNames(page)).toHaveLength(6);

    await h.availabilityFilter(page).selectOption('SOLD_OUT');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);

    // INACTIVE and SOLD_OUT are independent: no product is both.
    await h.statusFilter(page).selectOption('INACTIVE');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();

    await h.statusFilter(page).selectOption('ALL');
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await h.searchBox(page).fill('burger');
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger']);
  });

  test('a search or filter is local to the loaded list: it sends no request to the API', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const before = stub.state.calls.length;
    await h.searchBox(page).fill('cola');
    await h.statusFilter(page).selectOption('ACTIVE');
    await expect.poll(() => h.rowNames(page)).toEqual(['Cola']);
    expect(stub.state.calls.length).toBe(before);
  });
});

test.describe('opening a product', () => {
  test('the pencil opens the editor on the product, and Back returns to the same category', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await h.editLink(page, 'Spicy Chicken Burger').click();

    await expect(page).toHaveURL(new RegExp(`/menu/products/${pid(2)}`));
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Spicy Chicken Burger');
    await expect(page.locator('#product-name')).toHaveValue('Spicy Chicken Burger');
    await expect(page.locator('#product-basePrice')).toHaveValue('95.50');

    await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click();
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    await expect(h.categoryButton(page, 'Burgers')).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
  });

  test('a product opened from the All view loads in the editor and Back lists it again', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.editLink(page, 'Mint Lemonade').click();
    await expect(page.locator('#product-name')).toHaveValue('Mint Lemonade');
    await expect(page.locator('#product-basePrice')).toHaveValue('45.00');
    await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click();
    await expect(h.row(page, 'Mint Lemonade')).toBeVisible();
  });

  test('a product deleted meanwhile is reported by the editor instead of opening empty', async ({ page, context }) => {
    await h.openEditor(page, context, pid(999), { wait: false });
    await expect(page.getByText(msg('en', 'product.notFound'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'common.retry') })).toBeVisible();
    await expect(page.getByRole('link', { name: msg('en', 'product.backToMenu') })).toBeVisible();
  });
});

test.describe('reordering', () => {
  test.use({ viewport: { width: 1024, height: 900 } });

  test('the arrows move a product inside its category and send the complete new order', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await page.getByRole('button', { name: msg('en', 'menu.reorder.down', { name: 'Classic Burger' }) }).click();

    await expect.poll(() => h.rowNames(page)).toEqual(['Spicy Chicken Burger', 'Classic Burger', 'Veggie Burger', 'Double Smash']);
    const put = stub.writes().find((call) => call.method === 'PUT' && /\/products\/order$/.test(call.path));
    expect(put.body).toEqual({ categoryId: ID.catBurgers, productIds: [pid(2), pid(1), pid(3), pid(4)] });
    expect(stub.product(pid(2)).displayOrder).toBe(0);
  });

  test('ordering is not offered in the All view or while a search hides rows', async ({ page, context }) => {
    await h.openMenu(page, context);
    // All view: no arrows at all.
    await expect(page.getByRole('button', { name: /^Move .* down$/ })).toHaveCount(0);
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByRole('button', { name: msg('en', 'menu.reorder.down', { name: 'Classic Burger' }) })).toBeVisible();
    await h.searchBox(page).fill('burger');
    await expect(page.getByRole('button', { name: /^Move .* down$/ })).toHaveCount(0);
    await expect(page.getByText(msg('en', 'menu.reorder.filtered'))).toBeVisible();
    await h.searchBox(page).fill('');
    await expect(page.getByRole('button', { name: msg('en', 'menu.reorder.down', { name: 'Classic Burger' }) })).toBeVisible();
  });

  // Phase 6A-7: an `ORDER_MISMATCH` answer has its own message now (the list changed elsewhere), and the
  // saved order is reloaded -- the generic "could not save" text is for the other failures.
  test('a failed reorder tells the user and reloads the saved order', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    stub.fail('PUT', /\/products\/order$/, { status: 409, code: 'ORDER_MISMATCH', message: 'The list changed.' });
    await page.getByRole('button', { name: msg('en', 'menu.reorder.down', { name: 'Classic Burger' }) }).click();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') })).toBeVisible();
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    expect(stub.product(pid(1)).displayOrder).toBe(0);
  });
});
