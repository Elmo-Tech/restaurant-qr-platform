/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-6 (first-use guidance and secondary actions) browser regressions, on the menu-m0 harness:
 *   - the complete first-use journey: no Menu -> create the first Menu -> create the first Category -> add the first
 *     Product, driven only by contextual empty states (no extra banner);
 *   - Add Product stays visible with actionable guidance while no Category exists, and never opens the Product
 *     editor before a Category exists;
 *   - permission variants: view-only and Branch-scoped members get honest read-only guidance and no fake action;
 *   - failure recovery: a failed Menu / Category create keeps the typed values, creates nothing, and a retry creates
 *     exactly one; a failed Start Fresh keeps its confirmation dialog open with a retryable error;
 *   - Start Fresh moved into the secondary Manage menu with its confirmation, request body and behaviour unchanged;
 *   - keyboard operation of the Manage menu, English LTR / Arabic RTL and 320 / 390 px layouts.
 * The stub is UI evidence only, not Backend evidence; the Backend guards stay the authority for every write.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { seedCatalogue, ID } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const MANAGE = ['menu.view', 'menu.manage'];
const VIEW_ONLY = ['menu.view'];

const manageMenu = (page, locale = 'en') => page.getByRole('button', { name: msg(locale, 'menu.manage.action') });
const startFreshItem = (page, locale = 'en') => page.getByRole('menuitem', { name: msg(locale, 'menu.fresh.action') });
const addProductButton = (page, locale = 'en') => page.getByRole('button', { name: msg(locale, 'menu.products.add') });
const addProductLink = (page, locale = 'en') => page.getByRole('link', { name: msg(locale, 'menu.products.add') });
const dialog = (page) => page.getByRole('dialog');
const menuPosts = (stub) => stub.writes().filter((call) => call.method === 'POST' && /\/menus$/.test(call.path));
const categoryPosts = (stub) => stub.writes().filter((call) => call.method === 'POST' && /\/categories$/.test(call.path));
const startFreshPosts = (stub) => stub.writes().filter((call) => call.method === 'POST' && /\/menus\/start-fresh$/.test(call.path));
const productPosts = (stub) => stub.writes().filter((call) => call.method === 'POST' && /\/products$/.test(call.path));

/** A restaurant that has not started its menu yet. */
function emptyCatalogue() {
  const data = seedCatalogue();
  data.menus = [];
  data.categories = [];
  data.products = [];
  data.variants = {};
  return data;
}

/** A restaurant with one Menu and no Category. */
function menuOnlyCatalogue() {
  const data = emptyCatalogue();
  data.menus = [seedCatalogue().menus[0]];
  return data;
}

async function createFirstMenu(page, name = 'First Menu') {
  await page.getByRole('button', { name: msg('en', 'menu.menus.new') }).click();
  await expect(dialog(page)).toBeVisible();
  await page.locator('#menu-nameInternal').fill('first-menu');
  await page.locator('#menu-name').fill(name);
  await dialog(page).getByRole('button', { name: msg('en', 'menu.menus.create') }).click();
}

async function createFirstCategory(page, name = 'Mains') {
  await page.locator('#category-name').fill(name);
  await dialog(page).getByRole('button', { name: msg('en', 'menu.categories.create') }).click();
}

test.describe('first-use journey', () => {
  test('no menu -> first menu -> first category -> first product, using only contextual empty states', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE, catalogue: emptyCatalogue(), wait: 'none' });

    // Step 1: the only thing offered is the first Menu.
    await expect(page.getByText(msg('en', 'menu.menus.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.menus.emptyHint'))).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.menus.new') })).toBeVisible();
    await expect(addProductLink(page)).toHaveCount(0);
    await expect(addProductButton(page)).toHaveCount(0);

    await createFirstMenu(page);
    await expect(dialog(page)).toHaveCount(0);
    expect(menuPosts(stub)).toHaveLength(1);
    expect(stub.state.menus).toHaveLength(1);
    expect(stub.state.menus[0].isPrimary).toBe(true);

    // Step 2: the Category rail and the Product panel both guide to the first Category; Add Product stays visible.
    await expect(page.getByText(msg('en', 'menu.categories.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.categories.emptyHint'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.noCategoryTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.noCategoryHint'))).toBeVisible();
    await expect(addProductButton(page)).toBeVisible();
    // Guidance, not a dead link: no Product editor route exists yet.
    await expect(addProductLink(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/products\/new/);

    await addProductButton(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(page).not.toHaveURL(/\/products\/new/);
    await createFirstCategory(page);
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryPosts(stub)).toHaveLength(1);
    expect(stub.state.categories).toHaveLength(1);

    // Step 3: with a Category selected, the normal Add Product link is offered again.
    await expect(addProductLink(page).first()).toBeVisible();
    await addProductLink(page).first().click();
    await expect(page.locator('#product-name')).toBeVisible();
    await expect(page.locator('#product-category')).toHaveValue(stub.state.categories[0].id);
    await page.locator('#product-name').fill('First Product');
    await page.locator('#product-basePrice').fill('45.00');
    await h.createButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'product.createdNotice') })).toBeVisible();
    expect(productPosts(stub)).toHaveLength(1);

    await page.getByRole('link', { name: msg('en', 'product.backToMenu') }).click();
    await expect.poll(() => h.rowNames(page)).toEqual(['First Product']);
    expect(await h.noOverflow(page)).toBe(true);
  });

  test('the Category empty state itself opens the same create dialog (one mutation path)', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE, catalogue: menuOnlyCatalogue(), wait: 'none' });
    await expect(page.getByText(msg('en', 'menu.categories.emptyTitle'))).toBeVisible();
    await page.getByRole('button', { name: msg('en', 'menu.categories.add') }).first().click();
    await expect(dialog(page)).toBeVisible();
    await createFirstCategory(page, 'Starters');
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryPosts(stub)).toHaveLength(1);
    expect(stub.state.categories[0].translation.name).toBe('Starters');
  });
});

test.describe('permission variants', () => {
  for (const [label, options] of [
    ['menu.view only', { permissions: VIEW_ONLY }],
    ['menu.manage on a Branch-scoped membership', { permissions: MANAGE, allBranches: false }],
  ]) {
    test(`${label}: honest read-only first-use guidance and no fake action`, async ({ page, context }) => {
      const stub = await h.openMenu(page, context, { ...options, catalogue: emptyCatalogue(), wait: 'none' });
      await expect(page.getByText(msg('en', 'menu.menus.emptyTitle'))).toBeVisible();
      await expect(page.getByRole('button', { name: msg('en', 'menu.menus.new') })).toHaveCount(0);
      await expect(manageMenu(page)).toHaveCount(0);
      await expect(startFreshItem(page)).toHaveCount(0);
      await expect(addProductButton(page)).toHaveCount(0);
      await expect(addProductLink(page)).toHaveCount(0);
      expect(stub.writes()).toHaveLength(0);
      await h.stopStub();

      const scoped = await h.openMenu(page, context, { ...options, catalogue: menuOnlyCatalogue(), wait: 'none' });
      await expect(page.getByText(msg('en', 'menu.categories.emptyTitle'))).toBeVisible();
      await expect(page.getByText(msg('en', 'menu.categories.emptyHintReadOnly'))).toBeVisible();
      await expect(page.getByRole('button', { name: msg('en', 'menu.categories.add') })).toHaveCount(0);
      await expect(page.getByText(msg('en', 'menu.products.selectCategory'))).toBeVisible();
      await expect(addProductButton(page)).toHaveCount(0);
      expect(scoped.writes()).toHaveLength(0);
    });
  }
});

test.describe('failure recovery', () => {
  test('a failed first Menu create keeps the dialog and the typed values, creates nothing, and a retry creates exactly one', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE, catalogue: emptyCatalogue(), wait: 'none' });
    stub.fail('POST', /\/menus$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await createFirstMenu(page);
    await expect(dialog(page)).toBeVisible();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(page.locator('#menu-name')).toHaveValue('First Menu');
    expect(stub.state.menus).toHaveLength(0);

    stub.clearRules();
    await dialog(page).getByRole('button', { name: msg('en', 'menu.menus.create') }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(menuPosts(stub)).toHaveLength(2);
    expect(stub.state.menus).toHaveLength(1);
  });

  test('a failed first Category create keeps the guidance state, creates nothing, and a retry creates exactly one', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE, catalogue: menuOnlyCatalogue(), wait: 'none' });
    stub.fail('POST', /\/categories$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await addProductButton(page).click();
    await expect(dialog(page)).toBeVisible();
    await createFirstCategory(page);
    await expect(dialog(page)).toBeVisible();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(page.locator('#category-name')).toHaveValue('Mains');
    expect(stub.state.categories).toHaveLength(0);

    stub.clearRules();
    await dialog(page).getByRole('button', { name: msg('en', 'menu.categories.create') }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(categoryPosts(stub)).toHaveLength(2);
    expect(stub.state.categories).toHaveLength(1);
  });

  test('a failed Start Fresh keeps the confirmation open with a retryable error and never claims success', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE });
    stub.fail('POST', /\/menus\/start-fresh$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await manageMenu(page).click();
    await startFreshItem(page).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole('checkbox').check();
    await dialog(page).getByRole('button', { name: msg('en', 'menu.fresh.submit') }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    expect(stub.state.menus.filter((menu) => menu.isPrimary)).toHaveLength(1);
    expect(stub.state.menus[0].id).toBe(ID.menuMain);

    stub.clearRules();
    await dialog(page).getByRole('button', { name: msg('en', 'menu.fresh.submit') }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(startFreshPosts(stub)).toHaveLength(2);
    expect(stub.state.menus.find((menu) => menu.isPrimary).id).not.toBe(ID.menuMain);
  });
});

test.describe('Start Fresh is a secondary Manage action with unchanged confirmation and behaviour', () => {
  test('it is not on the daily surface, opens from Manage, requires the acknowledgement, and writes only after it', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE });
    // Secondary: menu and category management stay discoverable, Start Fresh no longer sits beside them.
    await expect(page.getByRole('button', { name: msg('en', 'menu.menus.edit'), exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: msg('en', 'menu.categories.add') }).first()).toBeVisible();
    await expect(startFreshItem(page)).toHaveCount(0);
    await expect(page.getByText(msg('en', 'menu.fresh.action'))).toHaveCount(0);

    await manageMenu(page).click();
    await expect(startFreshItem(page)).toBeVisible();
    await startFreshItem(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.fresh.description'))).toBeVisible();

    // Submitting without the acknowledgement is refused and writes nothing.
    await dialog(page).getByRole('button', { name: msg('en', 'menu.fresh.submit') }).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'menu.fresh.confirmRequired') })).toBeVisible();
    expect(startFreshPosts(stub)).toHaveLength(0);

    // Cancelling writes nothing and leaves the catalogue untouched.
    await dialog(page).getByRole('button', { name: msg('en', 'common.cancel') }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(startFreshPosts(stub)).toHaveLength(0);
    expect(stub.state.menus).toHaveLength(2);

    // Reopening starts from a clean confirmation, and the request body is unchanged.
    await manageMenu(page).click();
    await startFreshItem(page).click();
    await expect(dialog(page).getByRole('checkbox')).not.toBeChecked();
    await dialog(page).getByRole('checkbox').check();
    await dialog(page).getByRole('button', { name: msg('en', 'menu.fresh.submit') }).click();
    await expect(dialog(page)).toHaveCount(0);
    expect(startFreshPosts(stub)).toHaveLength(1);
    expect(startFreshPosts(stub)[0].body).toEqual({
      expectedPrimaryMenuId: ID.menuMain,
      confirmation: 'ARCHIVE_AND_START_FRESH',
    });
    // Archival, not deletion: the old menus are still there, and a new empty primary menu is selected.
    expect(stub.state.menus).toHaveLength(3);
    expect(stub.state.menus.filter((menu) => menu.status === 'ACTIVE')).toHaveLength(1);
    await expect(page.getByRole('combobox', { name: msg('en', 'menu.menus.label') })).toHaveValue(
      stub.state.menus.find((menu) => menu.isPrimary).id,
    );
  });

  test('keyboard: ArrowDown opens Manage with the item focused, Escape closes it and returns focus to the trigger', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE });
    await manageMenu(page).focus();
    await page.keyboard.press('ArrowDown');
    await expect(startFreshItem(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(startFreshItem(page)).toHaveCount(0);
    await expect(manageMenu(page)).toBeFocused();
  });

  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    for (const [vpName, viewport] of [['320', { width: 320, height: 640 }], ['390', { width: 390, height: 844 }]]) {
      test.describe(`${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px`, () => {
        test.use({ viewport });

        test('first-use guidance and the Manage menu fit without overflow', async ({ page, context }) => {
        await h.openMenu(page, context, { permissions: MANAGE, locale, catalogue: menuOnlyCatalogue(), wait: 'none' });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(page.getByText(msg(locale, 'menu.products.noCategoryTitle'))).toBeVisible();
        await expect(addProductButton(page, locale)).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);

        await h.stopStub();
        await h.openMenu(page, context, { permissions: MANAGE, locale });
        await manageMenu(page, locale).click();
        await expect(startFreshItem(page, locale)).toBeVisible();
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `first-use-${locale}-${vpName}`, { fullPage: true });
        });
      });
    }
  }
});
