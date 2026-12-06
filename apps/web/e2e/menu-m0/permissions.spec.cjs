/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: the permission matrix of the Staff Menu workspace and the Product editor routes.
 *   - no `menu.view`                          -> the workspace refuses to render
 *   - `menu.view` only                        -> read-only list: no write affordance anywhere
 *   - `menu.manage` but Branch-scoped         -> read-only plus the "full scope" explanation
 *   - `menu.manage` with all branches         -> full authoring
 * This is UI gating only (UX hints); the Backend guards stay the authority, which the stub mirrors with 403s.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, ID, msg, RESTAURANT_ID } = h;

test.afterEach(async () => { await h.stopStub(); });

const VIEW_ONLY = ['menu.view'];
const MANAGE = ['menu.view', 'menu.manage'];

const addProduct = (page) => page.getByRole('link', { name: msg('en', 'menu.products.add') });
const newMenu = (page) => page.getByRole('button', { name: msg('en', 'menu.menus.new') });
const addCategory = (page) => page.getByRole('button', { name: msg('en', 'menu.categories.add') });
const editMenu = (page) => page.getByRole('button', { name: msg('en', 'menu.menus.edit'), exact: true });
const setPrimary = (page) => page.getByRole('button', { name: msg('en', 'menu.menus.setPrimary') });
// Phase 6A-6: Start Fresh is a secondary action inside the visible Manage menu, never a daily-surface button.
const manageMenu = (page) => page.getByRole('button', { name: msg('en', 'menu.manage.action') });
const startFresh = (page) => page.getByRole('menuitem', { name: msg('en', 'menu.fresh.action') });
const importEntry = (page) => page.getByRole('link', { name: msg('en', 'import.entry') });
const anyEditLink = (page) => page.getByRole('link', { name: /^Edit / });
const needsScope = (page) => page.getByText(msg('en', 'menu.needsFullScope'));
const readOnlyNote = (page) => page.getByText(msg('en', 'menu.products.readOnlyNote'));

/** Asserts the whole workspace is read-only for this member. */
async function expectReadOnly(page) {
  expect(await h.rowNames(page)).toHaveLength(7);
  await expect(addProduct(page)).toHaveCount(0);
  await expect(anyEditLink(page)).toHaveCount(0);
  await expect(newMenu(page)).toHaveCount(0);
  await expect(addCategory(page)).toHaveCount(0);
  await expect(editMenu(page)).toHaveCount(0);
  await expect(manageMenu(page)).toHaveCount(0);
  await expect(startFresh(page)).toHaveCount(0);
  await expect(importEntry(page)).toHaveCount(0);
  // Read-only means static status indicators, never disabled switches, plus an explanation.
  await expect(h.rows(page).getByRole('switch')).toHaveCount(0);
  await expect(h.rows(page).getByRole('button')).toHaveCount(0);
  await expect(readOnlyNote(page)).toBeVisible();
  await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.available'));
  await expect(h.row(page, 'Double Smash')).toContainText(msg('en', 'menu.products.state.soldOut'));
  // Search and filters are reads: they stay usable for a read-only member.
  await h.searchBox(page).fill('cola');
  expect(await h.rowNames(page)).toEqual(['Cola']);
  await h.searchBox(page).fill('');
  expect(await h.rowNames(page)).toHaveLength(7);
}

test.describe('menu workspace permissions', () => {
  test('without menu.view the workspace is refused and no menu data is requested by the page', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: ['orders.view'], wait: 'none' });
    await expect(page.getByText(msg('en', 'guard.noPermission.menu'))).toBeVisible();
    await expect(h.rows(page)).toHaveCount(0);
    await expect(h.searchBox(page)).toHaveCount(0);
    expect(stub.reads(/\/(menus|categories|products)/)).toHaveLength(0);
  });

  test('menu.view only: a read-only list with no write affordance and no fake action', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: VIEW_ONLY });
    await expectReadOnly(page);
    // Read-only is not the "needs full scope" case: that note is for members who hold menu.manage.
    await expect(needsScope(page)).toHaveCount(0);
    // Sold-out state is still visible as text.
    await expect(h.row(page, 'Double Smash')).toContainText(msg('en', 'menu.products.state.soldOut'));
  });

  test('menu.view only: there is no switch to operate, and tapping the static status sends nothing', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: VIEW_ONLY });
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveCount(0);
    await h.row(page, 'Classic Burger').getByText(msg('en', 'menu.products.state.available')).click();
    expect(stub.writes()).toHaveLength(0);
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.available'));
  });

  test('menu.manage on a Branch-scoped membership: read-only, with the full-scope explanation', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, allBranches: false });
    await expect(needsScope(page)).toBeVisible();
    await expectReadOnly(page);
  });

  test('menu.manage with all branches: full authoring affordances', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, allBranches: true });
    await expect(needsScope(page)).toHaveCount(0);
    await expect(addProduct(page)).toBeVisible();
    await expect(h.editLink(page, 'Classic Burger')).toBeVisible();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeEnabled();
    await expect(newMenu(page)).toBeVisible();
    await expect(addCategory(page)).toBeVisible();
    await expect(editMenu(page)).toBeVisible();
    // Secondary action: not on the daily surface, but one keyboard-reachable Manage menu away.
    await expect(manageMenu(page)).toBeVisible();
    await expect(startFresh(page)).toHaveCount(0);
    await manageMenu(page).click();
    await expect(startFresh(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(startFresh(page)).toHaveCount(0);
    // The primary menu already is primary; a non-primary one offers the switch.
    await expect(setPrimary(page)).toHaveCount(0);
    await page.getByRole('combobox', { name: msg('en', 'menu.menus.label') }).selectOption(ID.menuBrunch);
    await expect(setPrimary(page)).toBeVisible();
  });

  test('Menu Import entry needs the platform feature AND full manage authority', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, restaurant: { features: { MENU_IMPORT: true } } });
    await expect(importEntry(page)).toBeVisible();
    await expect(importEntry(page)).toHaveAttribute('href', `/staff/restaurants/${RESTAURANT_ID}/menu/import`);
    await h.stopStub();

    await h.openMenu(page, context, { permissions: MANAGE, restaurant: { features: { MENU_IMPORT: false } } });
    await expect(importEntry(page)).toHaveCount(0);
    await h.stopStub();

    await h.openMenu(page, context, { permissions: VIEW_ONLY, restaurant: { features: { MENU_IMPORT: true } } });
    await expect(importEntry(page)).toHaveCount(0);
    await h.stopStub();

    await h.openMenu(page, context, { permissions: MANAGE, allBranches: false, restaurant: { features: { MENU_IMPORT: true } } });
    await expect(importEntry(page)).toHaveCount(0);
    await h.stopStub();

    // A demo that has expired its trial never shows the import entry either.
    await h.openMenu(page, context, { permissions: MANAGE, restaurant: { features: { MENU_IMPORT: true }, demoExpiresAt: '2030-01-01T00:00:00.000Z' } });
    await expect(importEntry(page)).toHaveCount(0);
  });

  test('a permission removed while the page is open is enforced by the API and explained', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE });
    stub.setPermissions(['menu.view']);
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.PERMISSION_DENIED') })).toBeVisible();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true');
    expect(h.saved(pid(1)).availability).toBe('AVAILABLE');
  });

  test('read access removed while the page is open shows the refusal on the next read', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE });
    stub.setPermissions([]);
    await h.categoryButton(page, 'Burgers').click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.PERMISSION_DENIED') })).toBeVisible();
  });
});

test.describe('product editor routes', () => {
  for (const [label, options] of [
    ['menu.view only', { permissions: VIEW_ONLY }],
    ['menu.manage on a Branch-scoped membership', { permissions: MANAGE, allBranches: false }],
  ]) {
    test(`${label}: the create and edit routes are refused entirely, never shown as a read-only editor`, async ({ page, context }) => {
      const stub = await h.openEditor(page, context, pid(1), { ...options, wait: false });
      await expect(page.getByText(msg('en', 'guard.noPermission.menuManage'))).toBeVisible();
      await expect(page.locator('#product-name')).toHaveCount(0);
      await expect(h.saveButton(page)).toHaveCount(0);
      await page.goto(h.NEW_PRODUCT);
      await expect(page.getByText(msg('en', 'guard.noPermission.menuManage'))).toBeVisible();
      await expect(page.locator('#product-name')).toHaveCount(0);
      expect(stub.writes()).toHaveLength(0);
    });
  }

  test('a member without menu.view at all is refused the editor too', async ({ page, context }) => {
    await h.openEditor(page, context, pid(1), { permissions: ['menu.manage'], wait: false });
    await expect(page.getByText(msg('en', 'guard.noPermission.menuManage'))).toBeVisible();
  });

  test('full authority opens both editor routes', async ({ page, context }) => {
    await h.openEditor(page, context, pid(1), { permissions: MANAGE });
    await expect(page.locator('#product-name')).toHaveValue('Classic Burger');
    await page.goto(h.NEW_PRODUCT);
    await expect(page.locator('#product-name')).toBeVisible();
  });
});

test.describe('session and restaurant guards', () => {
  test('a suspended restaurant is not operational for the menu workspace', async ({ page, context }) => {
    await h.openMenu(page, context, { restaurant: { status: 'SUSPENDED' }, wait: 'none' });
    await expect(page.getByText(msg('en', 'guard.notOperational', { state: msg('en', 'guard.state.suspended') }))).toBeVisible();
    await expect(h.rows(page)).toHaveCount(0);
  });

  test('an inactive restaurant is not operational for the product editor', async ({ page, context }) => {
    await h.openEditor(page, context, pid(1), { restaurant: { status: 'INACTIVE' }, wait: false });
    await expect(page.getByText(msg('en', 'guard.notOperational', { state: msg('en', 'guard.state.inactive') }))).toBeVisible();
  });

  test('a restaurant the member does not belong to is not found', async ({ page, context }) => {
    await h.start(context);
    await page.goto('/staff/restaurants/99999999-9999-4999-8999-999999999999/menu');
    await expect(page.getByText(msg('en', 'guard.restaurantNotFound'))).toBeVisible();
  });

  test('an unauthenticated session is sent to login', async ({ page, context }) => {
    await h.start(context, { before: (s) => { s.state.auth.status = 401; } });
    await page.goto(h.PAGE);
    await expect(page).toHaveURL(/\/login/);
  });

  test('a backend outage while checking the session is an error, not a login redirect', async ({ page, context }) => {
    await h.start(context, { before: (s) => { s.state.auth.status = 503; } });
    await page.goto(h.PAGE);
    await expect(page.getByText(msg('en', 'guard.sessionError'))).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
  });

  test('a session that expires while the page is open sends the next read to login', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    // A real expiry: the session is gone for every request, including the login page's own session check.
    stub.state.auth.status = 401;
    stub.fail('GET', /\/products$/, { status: 401, code: 'UNAUTHENTICATED', message: 'Not authenticated' });
    await h.categoryButton(page, 'Drinks').click();
    await expect(page).toHaveURL(/\/login/);
  });
});
