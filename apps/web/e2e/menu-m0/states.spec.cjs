/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: the empty, loading, error and recovery states of the Staff Menu workspace and the
 * Product editor (Approved UX state checklist: no Menu, no Category, no Products, no match, loading, API error,
 * no connectivity).
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const MANAGE = ['menu.view', 'menu.manage'];
const VIEW_ONLY = ['menu.view'];
const addProduct = (page) => page.getByRole('link', { name: msg('en', 'menu.products.add') });
const retry = (page) => page.getByRole('button', { name: msg('en', 'common.retry') });
const TEMP = 'Temporarily unavailable';
const tempAlert = (page) => h.alerts(page).filter({ hasText: TEMP });

/** A catalogue with the given parts emptied. */
function catalogue({ menus = true, categories = true, products = true } = {}) {
  const { seedCatalogue } = require('./stub-api.cjs');
  const data = seedCatalogue();
  if (!menus) { data.menus = []; data.categories = []; data.products = []; }
  else if (!categories) { data.categories = []; data.products = []; }
  else if (!products) data.products = [];
  return data;
}

test.describe('empty states', () => {
  test('no menu: first-menu guidance for a manager, none to act on for view-only', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, catalogue: catalogue({ menus: false }), wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.menus.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.menus.emptyHint'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.menus.new') })).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.categories.selectMenu'))).toBeVisible();
    // Nothing can be added to a menu that does not exist.
    await expect(addProduct(page)).toHaveCount(0);
    await h.stopStub();

    await h.openMenu(page, context, { permissions: VIEW_ONLY, catalogue: catalogue({ menus: false }), wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.menus.emptyTitle'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.menus.new') })).toHaveCount(0);
  });

  test('a menu without categories: Add Product stays visible and guides the manager to create a category first', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, catalogue: catalogue({ categories: false }), wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.categories.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.categories.emptyHint'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.categories.add') }).first()).toBeVisible();
    // Phase 6A-6: the product panel keeps Add Product visible with actionable guidance instead of hiding it.
    await expect(page.getByText(msg('en', 'menu.products.noCategoryTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.noCategoryHint'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.categories.create') })).toBeVisible();
    // It is guidance, not a dead link: a Product cannot exist without a Category (Approved UX, Flow 2 step 0), so
    // no Product editor route is offered until one exists.
    await expect(addProduct(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: msg('en', 'menu.products.add') })).toBeVisible();
    await h.stopStub();

    await h.openMenu(page, context, { permissions: VIEW_ONLY, catalogue: catalogue({ categories: false }), wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.categories.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.categories.emptyHintReadOnly'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.categories.add') })).toHaveCount(0);
    // Read-only keeps the plain explanation and no fake action.
    await expect(page.getByText(msg('en', 'menu.products.selectCategory'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.products.add') })).toHaveCount(0);
  });

  test('a category without products: empty state with Add Product for a manager (to that category), nothing for view-only', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, catalogue: catalogue({ products: false }), wait: 'none' });
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByText(msg('en', 'menu.products.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyHint'))).toBeVisible();
    await expect(addProduct(page).first()).toHaveAttribute('href', new RegExp(`/menu/products/new\\?categoryId=${ID.catBurgers}&menu=${ID.menuMain}&category=${ID.catBurgers}$`));
    // An empty list has nothing to search or filter.
    await expect(h.searchBox(page)).toHaveCount(0);
    await h.stopStub();

    await h.openMenu(page, context, { permissions: VIEW_ONLY, catalogue: catalogue({ products: false }), wait: 'none' });
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByText(msg('en', 'menu.products.emptyTitle'))).toBeVisible();
    await expect(addProduct(page)).toHaveCount(0);
  });

  test('no search match is a state of its own (not the empty-category state) and filters stay in place', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.searchBox(page).fill('nothing-like-this');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyTitle'))).toHaveCount(0);
    await expect(h.searchBox(page)).toBeVisible();
    await expect(h.statusFilter(page)).toBeVisible();
  });

  test('the product editor with no category: the form cannot be submitted and nothing is created', async ({ page, context }) => {
    const stub = await h.openNew(page, context, { catalogue: catalogue({ categories: false }) });
    await expect(page.locator('#product-category')).toHaveValue('');
    await page.locator('#product-name').fill('Orphan');
    await h.createButton(page).click();
    expect(await page.locator('#product-category').evaluate((el) => el.matches(':invalid'))).toBe(true);
    expect(stub.writes()).toHaveLength(0);
  });
});

test.describe('loading states', () => {
  test('menus, categories and products each show their own loading text, then the content', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { wait: 'none', before: (s) => { s.state.holds = [s.hold('GET', /\/menus$/)]; } });
    await expect(page.getByText(msg('en', 'menu.menus.loading'))).toBeVisible();
    stub.state.holds[0].release();
    await expect(page.getByRole('combobox', { name: msg('en', 'menu.menus.label') })).toBeVisible();

    const products = stub.hold('GET', /\/products$/);
    await h.categoryButton(page, 'Drinks').click();
    await expect(page.getByText(msg('en', 'menu.products.loading'))).toBeVisible();
    // Never a stale list under the new selection while loading.
    await expect(h.rows(page)).toHaveCount(0);
    products.release();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(page.getByText(msg('en', 'menu.products.loading'))).toHaveCount(0);
  });

  test('the product editor shows a loading state, then the product', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, h.pid(2), { wait: false, before: (s) => { s.state.holds = [s.hold('GET', /\/products$/)]; } });
    await expect(page.getByText(msg('en', 'product.loading'))).toBeVisible();
    stub.state.holds[0].release();
    await expect(page.locator('#product-name')).toHaveValue('Spicy Chicken Burger');
  });
});

test.describe('failure and recovery', () => {
  // Persistent rules throughout: Next's dev server runs each load effect twice, and a one-shot failure would be
  // consumed by the discarded first request.
  test('menus fail to load: message with Retry, and Retry loads them', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { wait: 'none', before: (s) => s.fail('GET', /\/menus$/) });
    await expect(tempAlert(page)).toBeVisible();
    await expect(h.rows(page)).toHaveCount(0);
    stub.clearRules();
    await retry(page).click();
    await expect(h.rows(page).first()).toBeVisible();
    await expect(tempAlert(page)).toHaveCount(0);
  });

  test('categories fail to load: the error sits in the category panel with Retry, which recovers the whole selection', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { wait: 'none', before: (s) => s.fail('GET', /\/categories$/) });
    await expect(tempAlert(page)).toBeVisible();
    // The menu itself still loaded.
    await expect(page.getByRole('combobox', { name: msg('en', 'menu.menus.label') })).toBeVisible();
    stub.clearRules();
    await retry(page).click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
  });

  test('products fail to load: the error shows in the product panel with Retry', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { wait: 'none', before: (s) => s.fail('GET', /\/products$/) });
    await expect(tempAlert(page)).toBeVisible();
    await expect(h.categoryButton(page, 'Burgers')).toBeVisible();
    stub.clearRules();
    await retry(page).click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
    await expect(tempAlert(page)).toHaveCount(0);
  });

  test('a category switch that fails shows the error under the new selection and never the old category list', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    stub.fail('GET', /\/products$/);
    await h.categoryButton(page, 'Drinks').click();
    await expect(tempAlert(page)).toBeVisible();
    await expect(h.rows(page)).toHaveCount(0);
    stub.clearRules();
    await retry(page).click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
  });

  test('no connectivity is reported as such and recovers when the connection returns', async ({ page, context }) => {
    await h.openMenu(page, context);
    await page.route('**/api/v1/restaurants/**', (route) => route.abort('internetdisconnected'));
    await h.categoryButton(page, 'Drinks').click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.network') })).toBeVisible();
    await page.unroute('**/api/v1/restaurants/**');
    await retry(page).click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
  });

  test('a failed write while offline keeps the confirmed state and does not claim success', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await page.route('**/api/v1/restaurants/**', (route) => (route.request().method() === 'PATCH' ? route.abort('internetdisconnected') : route.continue()));
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.network') })).toBeVisible();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true');
    expect(h.saved(h.pid(1)).availability).toBe('AVAILABLE');
    expect(stub.writes()).toHaveLength(0);
  });

  test('the editor: a failing sizes section reports itself with its own Retry while the rest of the form works', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, h.pid(7), { before: (s) => s.fail('GET', /\/variants$/) });
    await expect(page.locator('#product-name')).toHaveValue('Iced Coffee');
    await expect(tempAlert(page)).toBeVisible();
    stub.clearRules();
    await page.getByRole('button', { name: msg('en', 'common.retry') }).click();
    await expect(page.locator('[id^="variant-price-"]')).toHaveCount(3);
  });
});
