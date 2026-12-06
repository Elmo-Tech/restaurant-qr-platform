/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-2 (product list states, copy and read-only honesty) browser regressions, on the menu-m0 harness:
 *   - hidden (INACTIVE), sold out (SOLD_OUT) and available are three plainly worded, independent facts, in English and Arabic;
 *   - a read-only member sees static status indicators and an explanation, never disabled switches;
 *   - the availability lock is per product: one product's in-flight or failed write never freezes the others, and the
 *     confirmed state survives the refresh that follows;
 *   - empty states, no-match + "Clear filters", and the reasons reordering is unavailable (All view, filters);
 *   - long Arabic / Latin names wrap inside the row and the list controls are 44px targets below 1024px, LTR and RTL.
 * The stub is UI evidence only, not Backend evidence; the Backend guards stay the authority for every write.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct, seedCatalogue, ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const VIEW_ONLY = ['menu.view'];
const MANAGE = ['menu.view', 'menu.manage'];

const availabilityPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/availability$/.test(call.path));
const availabilityPath = (n) => new RegExp(`/products/${pid(n)}/availability$`);
const rowSwitches = (page) => h.rows(page).getByRole('switch');
const readOnlyNote = (page, locale = 'en') => page.getByText(msg(locale, 'menu.products.readOnlyNote'));
const reorderNote = (page) => page.getByTestId('reorder-note');
const clearFilters = (page, locale = 'en') => page.getByRole('button', { name: msg(locale, 'menu.products.clearFilters') });
const moveDown = (page, name) => page.getByRole('button', { name: msg('en', 'menu.reorder.down', { name }) });
const addProduct = (page, locale = 'en') => page.getByRole('link', { name: msg(locale, 'menu.products.add') });

/** A catalogue with every product removed (menus and categories kept). */
function withoutProducts() {
  const data = seedCatalogue();
  data.products = [];
  return data;
}

test.describe('plain-language states: hidden, sold out and available are different facts', () => {
  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    test(`${locale.toUpperCase()}: each state has its own words, and no technical status name reaches the screen`, async ({ page, context }) => {
      await h.openMenu(page, context, { locale });
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      const hidden = msg(locale, 'menu.products.state.hidden');
      const soldOut = msg(locale, 'menu.products.state.soldOut');
      const available = msg(locale, 'menu.products.state.available');

      const classic = h.row(page, 'Classic Burger'); // active + available
      await expect(classic).toContainText(available);
      await expect(classic).not.toContainText(hidden);
      await expect(classic).not.toContainText(soldOut);

      const veggie = h.row(page, 'Veggie Burger'); // INACTIVE + available: hidden from guests, still "available"
      await expect(veggie).toContainText(hidden);
      await expect(veggie).toContainText(available);
      await expect(veggie).not.toContainText(soldOut);

      const smash = h.row(page, 'Double Smash'); // active + SOLD_OUT: sold out temporarily, not hidden
      await expect(smash).toContainText(soldOut);
      await expect(smash).not.toContainText(hidden);

      // The wording is the customer-facing one, never the enum.
      const text = await h.rows(page).allTextContents();
      expect(text.join(' ')).not.toMatch(/INACTIVE|SOLD_OUT|AVAILABLE/);

      // The filters speak the same language.
      const options = (locator) => locator.locator('option').allTextContents();
      expect(await options(h.statusFilter(page, locale))).toEqual([
        msg(locale, 'menu.products.allStatuses'),
        msg(locale, 'menu.products.state.visible'),
        hidden,
      ]);
      expect(await options(h.availabilityFilter(page, locale))).toEqual([
        msg(locale, 'menu.products.allAvailability'),
        available,
        soldOut,
      ]);
    });
  }

  test('the two states are independent: a hidden, sold-out product stays hidden when it is made available again', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { before: (s) => { s.product(pid(3)).availability = 'SOLD_OUT'; } });
    const veggie = h.row(page, 'Veggie Burger');
    await expect(veggie).toContainText(msg('en', 'menu.products.state.hidden'));
    await expect(veggie).toContainText(msg('en', 'menu.products.state.soldOut'));
    await h.availabilitySwitch(page, 'Veggie Burger').click();
    await expect(veggie).toContainText(msg('en', 'menu.products.state.available'));
    await expect(veggie).toContainText(msg('en', 'menu.products.state.hidden'));
    expect(availabilityPatches(stub).map((call) => call.body)).toEqual([{ availability: 'AVAILABLE' }]);
    expect(h.saved(pid(3))).toMatchObject({ status: 'INACTIVE', availability: 'AVAILABLE' });
  });
});

test.describe('read-only honesty', () => {
  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    test(`${locale.toUpperCase()}: a view-only member sees static status indicators and an explanation, not disabled switches`, async ({ page, context }) => {
      const stub = await h.openMenu(page, context, { locale, permissions: VIEW_ONLY });
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      await expect(readOnlyNote(page, locale)).toBeVisible();
      await expect(rowSwitches(page)).toHaveCount(0);
      await expect(h.rows(page).getByRole('button')).toHaveCount(0);
      await expect(h.rows(page).getByRole('link')).toHaveCount(0);
      await expect(h.row(page, 'Classic Burger')).toContainText(msg(locale, 'menu.products.state.available'));
      await expect(h.row(page, 'Double Smash')).toContainText(msg(locale, 'menu.products.state.soldOut'));
      await expect(h.row(page, 'Veggie Burger')).toContainText(msg(locale, 'menu.products.state.hidden'));
      // Reading stays fully usable.
      await h.searchBox(page, locale).fill('cola');
      expect(await h.rowNames(page)).toEqual(['Cola']);
      expect(stub.writes()).toHaveLength(0);
    });
  }

  test('a Branch-scoped manager is read-only too: static indicators, the note, and the full-scope explanation', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE, allBranches: false });
    await expect(page.getByText(msg('en', 'menu.needsFullScope'))).toBeVisible();
    await expect(readOnlyNote(page)).toBeVisible();
    await expect(rowSwitches(page)).toHaveCount(0);
    await expect(h.row(page, 'Double Smash')).toContainText(msg('en', 'menu.products.state.soldOut'));
    expect(stub.writes()).toHaveLength(0);
  });

  test('a member with full manage authority sees switches and no read-only note', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE });
    await expect(readOnlyNote(page)).toHaveCount(0);
    await expect(rowSwitches(page)).toHaveCount(7);
    for (const name of ['Classic Burger', 'Double Smash', 'Cola']) await expect(h.availabilitySwitch(page, name)).toBeEnabled();
  });

  test('read-only copy never suggests an action that is not there, in an empty list either', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: VIEW_ONLY, catalogue: withoutProducts(), wait: 'none' });
    await h.allProductsButton(page).click();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyHintReadOnly'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllHint'))).toHaveCount(0);
    await expect(addProduct(page)).toHaveCount(0);
  });

  test('a permission removed while the page is open: the refusal is explained and the state stays the confirmed one', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: MANAGE });
    stub.setPermissions(['menu.view']);
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(h.row(page, 'Cola').getByRole('alert')).toContainText(msg('en', 'error.PERMISSION_DENIED'));
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'true');
    expect(h.saved(pid(6)).availability).toBe('AVAILABLE');
  });
});

test.describe('availability is locked per product, not for the whole list', () => {
  test('a slow write on one product leaves every other product usable, and each one confirms on its own', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1)); // Classic Burger
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.updating'));
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeDisabled();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true'); // nothing claimed yet

    // Every other product stays operable while that write is in flight.
    for (const name of ['Spicy Chicken Burger', 'Double Smash', 'Cola']) await expect(h.availabilitySwitch(page, name)).toBeEnabled();
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Cola')).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.updating')); // still waiting

    slow.release();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeEnabled();
    expect(availabilityPatches(stub).map((call) => call.path.split('/').slice(-2, -1)[0]).sort()).toEqual([pid(1), pid(6)].sort());
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
    expect(h.saved(pid(6)).availability).toBe('SOLD_OUT');
    expect(h.saved(pid(2)).availability).toBe('AVAILABLE'); // untouched
  });

  test('two taps on the same product in one tick send one request', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1));
    await h.availabilitySwitch(page, 'Classic Burger').evaluate((el) => { el.click(); el.click(); });
    slow.release();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    expect(availabilityPatches(stub)).toHaveLength(1);
  });

  test('a failed write is reported on its own row, restores the confirmed state, never touches another product, and a retry succeeds', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    stub.fail('PATCH', availabilityPath(1), { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await h.availabilitySwitch(page, 'Classic Burger').click();
    const failed = h.row(page, 'Classic Burger').getByRole('alert');
    await expect(failed).toContainText('Temporarily unavailable');
    await expect(failed).toContainText('Classic Burger'); // says WHICH product
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true');
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeEnabled();
    expect(h.saved(pid(1)).availability).toBe('AVAILABLE');

    // The other products are unaffected by it and carry no error.
    await expect(h.row(page, 'Cola').getByRole('alert')).toHaveCount(0);
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'false');
    await expect(failed).toBeVisible(); // Cola's success does not hide Classic's failure

    stub.clearRules();
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger').getByRole('alert')).toHaveCount(0);
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
  });

  test('the confirmed state stays on screen while the list refresh that follows is still in flight', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const refresh = stub.hold('GET', /\/products$/);
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect.poll(() => refresh.parked.length).toBeGreaterThan(0); // the write is confirmed; the refresh is parked
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(h.row(page, 'Classic Burger')).not.toContainText(msg('en', 'menu.products.updating'));
    refresh.release();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    expect(await h.rowNames(page)).toHaveLength(7);
  });

  test('a later refresh that shows a newer state from elsewhere wins over an earlier confirmation', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    stub.moveExternally(pid(1), { availability: 'AVAILABLE' }); // someone else makes it available again
    await h.availabilitySwitch(page, 'Cola').click(); // the list refresh that follows this write picks the change up
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'false');
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'true');
  });
});

test.describe('an availability write belongs to the workspace, not to the list that started it', () => {
  const classic = (page) => h.availabilitySwitch(page, 'Classic Burger');
  const cola = (page) => h.availabilitySwitch(page, 'Cola');
  const updating = msg('en', 'menu.products.updating');

  test('navigating away and back while the write is pending keeps the product locked, and the one write is never duplicated', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1)); // Classic Burger
    await classic(page).click();
    await expect.poll(() => slow.parked.length).toBe(1);

    await h.categoryButton(page, 'Drinks').click(); // the list is replaced by a fresh one
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await h.allProductsButton(page).click(); // ... and back: the same product again
    await expect(h.row(page, 'Classic Burger')).toContainText(updating);
    await expect(classic(page)).toBeDisabled();
    await h.categoryButton(page, 'Burgers').click(); // and in its own category
    await expect(h.row(page, 'Classic Burger')).toContainText(updating);
    await expect(classic(page)).toBeDisabled();
    await classic(page).evaluate((el) => { el.click(); el.click(); }); // nothing can start a second write
    expect(availabilityPatches(stub)).toHaveLength(1);

    slow.release();
    await expect(classic(page)).toBeEnabled();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.soldOut'));
    expect(availabilityPatches(stub)).toHaveLength(1);
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
  });

  test('a write confirmed while another category is on screen changes nothing there, and shows up when its product is listed again', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1));
    await classic(page).click();
    await expect.poll(() => slow.parked.length).toBe(1);
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);

    slow.release();
    await expect.poll(() => h.saved(pid(1)).availability).toBe('SOLD_OUT');
    expect(await h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']); // scope untouched
    await expect(h.alerts(page)).toHaveCount(0);
    await h.allProductsButton(page).click();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await expect(classic(page)).toBeEnabled();
  });

  test('independent products stay operable across navigation, and each write completes on its own', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1)); // Classic Burger stays in flight
    await classic(page).click();
    await expect.poll(() => slow.parked.length).toBe(1);

    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    for (const name of ['Mint Lemonade', 'Cola', 'Iced Coffee']) await expect(h.availabilitySwitch(page, name)).toBeEnabled();
    await cola(page).click(); // an independent write from the other category
    await expect(cola(page)).toHaveAttribute('aria-checked', 'false');

    await h.categoryButton(page, 'Burgers').click();
    await expect(h.row(page, 'Classic Burger')).toContainText(updating); // still the original write
    await expect(classic(page)).toBeDisabled();
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toBeEnabled();

    slow.release();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await h.allProductsButton(page).click();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await expect(cola(page)).toHaveAttribute('aria-checked', 'false');
    expect(availabilityPatches(stub).map((call) => call.path.split('/').slice(-2, -1)[0]).sort()).toEqual([pid(1), pid(6)].sort());
  });

  test('an older list response that arrives after the confirmation never puts the old state back', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slowWrite = stub.hold('PATCH', availabilityPath(1));
    await classic(page).click();
    await expect.poll(() => slowWrite.parked.length).toBe(1);

    // A list read made BEFORE the write is applied on the server: it carries "available" and is answered late.
    const lateList = stub.delayResponse('GET', /\/products$/);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => lateList.parked.length).toBe(1);

    slowWrite.release(); // the write is applied and confirmed meanwhile
    await expect.poll(() => availabilityPatches(stub)[0]?.answer?.status).toBe(200);

    lateList.release(); // the older answer (still "available") finally arrives, after the confirmation
    // Whatever order the browser delivers the requests in, the older answer must lose: the confirmed state is what stays.
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(classic(page)).toBeEnabled();
    await page.waitForTimeout(500);
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    expect(await h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
  });

  test('a failure after navigation is reported on the product row where it is listed, and releases the lock for a retry', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1));
    await classic(page).click();
    await expect.poll(() => slow.parked.length).toBe(1);
    await h.categoryButton(page, 'Drinks').click();
    await h.categoryButton(page, 'Burgers').click();
    await expect(classic(page)).toBeDisabled();

    stub.setPermissions(['menu.view']); // the Backend refuses the write when it is processed
    slow.release();
    const failed = h.row(page, 'Classic Burger').getByRole('alert');
    await expect(failed).toContainText(msg('en', 'error.PERMISSION_DENIED'));
    await expect(failed).toContainText('Classic Burger');
    await expect(classic(page)).toBeEnabled();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'true'); // the confirmed state
    expect(h.saved(pid(1)).availability).toBe('AVAILABLE');
    await expect(h.row(page, 'Spicy Chicken Burger').getByRole('alert')).toHaveCount(0);

    stub.setPermissions(['menu.view', 'menu.manage']);
    await classic(page).click(); // retry
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger').getByRole('alert')).toHaveCount(0);
  });

  test('moving between categories while a write is pending keeps the lock, and the category filter reset still works as before', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.searchBox(page).fill('burger');
    const slow = stub.hold('PATCH', availabilityPath(1));
    await classic(page).click();
    await expect.poll(() => slow.parked.length).toBe(1);
    await h.categoryButton(page, 'Drinks').click();
    await expect(h.searchBox(page)).toHaveValue(''); // the existing category-specific filter reset is unchanged
    await h.categoryButton(page, 'Burgers').click();
    await expect(classic(page)).toBeDisabled();
    slow.release();
    await expect(classic(page)).toHaveAttribute('aria-checked', 'false');
  });
});

test.describe('empty states and filters', () => {
  test('the All products view of an empty menu says so in its own words; a category keeps the category wording', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: MANAGE, catalogue: withoutProducts(), wait: 'none' });
    await h.allProductsButton(page).click();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllHint'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyTitle'))).toHaveCount(0); // "in this category" is wrong here
    await expect(addProduct(page).first()).toHaveAttribute('href', new RegExp(`/menu/products/new\\?menu=${ID.menuMain}&category=all$`)); // 6A-4: no category of its own, but the way back
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByText(msg('en', 'menu.products.emptyTitle'))).toBeVisible();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllTitle'))).toHaveCount(0);
  });

  test('Arabic: the All products empty state is localized and fits', async ({ page, context }) => {
    await h.openMenu(page, context, { locale: 'ar', permissions: MANAGE, catalogue: withoutProducts(), wait: 'none' });
    await h.allProductsButton(page, 'ar').click();
    await expect(page.getByText(msg('ar', 'menu.products.emptyAllTitle'))).toBeVisible();
    await expect(page.getByText(msg('ar', 'menu.products.emptyAllHint'))).toBeVisible();
    expect(await h.noOverflow(page)).toBe(true);
  });

  test('no match offers Clear filters, which resets the search and both filters and brings the list back', async ({ page, context }) => {
    await h.openMenu(page, context);
    await expect(clearFilters(page)).toHaveCount(0); // nothing to clear while nothing is filtered out
    await h.searchBox(page).fill('burger');
    await h.statusFilter(page).selectOption('INACTIVE');
    await h.availabilityFilter(page).selectOption('SOLD_OUT');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    await expect(clearFilters(page)).toBeVisible();

    await clearFilters(page).click();
    await expect(h.searchBox(page)).toHaveValue('');
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    expect(await h.rowNames(page)).toHaveLength(7);
    await expect(clearFilters(page)).toHaveCount(0);
  });

  test('the filters combine, and Clear filters is reachable by keyboard', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.statusFilter(page).selectOption('INACTIVE');
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    await h.statusFilter(page).selectOption('ALL');
    await h.availabilityFilter(page).selectOption('SOLD_OUT');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    await h.statusFilter(page).selectOption('INACTIVE');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    await clearFilters(page).focus();
    await page.keyboard.press('Enter');
    expect(await h.rowNames(page)).toHaveLength(7);
  });

  test('Arabic: no match shows the localized Clear filters', async ({ page, context }) => {
    await h.openMenu(page, context, { locale: 'ar' });
    await h.searchBox(page, 'ar').fill('zzzz-no-such');
    await expect(page.getByText(msg('ar', 'menu.products.noMatch'))).toBeVisible();
    await expect(clearFilters(page, 'ar')).toBeVisible();
    await clearFilters(page, 'ar').click();
    expect(await h.rowNames(page)).toHaveLength(7);
  });
});

test.describe('why reordering is not available', () => {
  // Below xl the arrows are the reorder control (above it, the drag grip); the arrows are what the checks look for.
  test.use({ viewport: { width: 1024, height: 900 } });

  test('All products: ordering is explained and no reorder control is offered', async ({ page, context }) => {
    await h.openMenu(page, context);
    await expect(reorderNote(page)).toHaveText(msg('en', 'menu.reorder.allView'));
    await expect(moveDown(page, 'Classic Burger')).toHaveCount(0);
    // Filtering inside All products keeps the (still true) explanation.
    await h.searchBox(page).fill('burger');
    await expect(reorderNote(page)).toHaveText(msg('en', 'menu.reorder.allView'));
  });

  test('a category: no note while ordering works; a filter explains why it paused, and clearing brings the controls back', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await expect(reorderNote(page)).toHaveCount(0);
    await expect(moveDown(page, 'Classic Burger')).toBeVisible();

    await h.searchBox(page).fill('burger');
    await expect(reorderNote(page)).toHaveText(msg('en', 'menu.reorder.filtered'));
    await expect(moveDown(page, 'Classic Burger')).toHaveCount(0);

    await h.searchBox(page).fill('');
    await expect(reorderNote(page)).toHaveCount(0);
    await expect(moveDown(page, 'Classic Burger')).toBeVisible();
  });

  test('a view-only member is told it is read-only, not given ordering advice for controls they can never have', async ({ page, context }) => {
    await h.openMenu(page, context, { permissions: VIEW_ONLY });
    await expect(reorderNote(page)).toHaveCount(0);
    await expect(readOnlyNote(page)).toBeVisible();
  });

  test('Arabic: the reorder explanation is localized', async ({ page, context }) => {
    await h.openMenu(page, context, { locale: 'ar' });
    await expect(reorderNote(page)).toHaveText(msg('ar', 'menu.reorder.allView'));
  });
});

/* ---------------------------------------------------------------- long names and touch targets */

const LONG_LATIN = 'Slow-roasted organic free-range chicken breast with smoked paprika glaze, charred corn salsa and herbed yoghurt';
const LONG_ARABIC = 'برجر لحم بقري أنجوس مشوي على الفحم مع صوص الجبن الشيدر المدخن والبصل المكرمل وشرائح المخلل البيتي';
const LONG_TOKEN = 'Supercalifragilisticexpialidocious-Hyperextraordinarily-Unbreakable-Product-Name-Without-Any-Spaces-0123456789';

/** Long Latin (hidden + featured, so the badge row is exercised), long Arabic, and one unbreakable token. */
const withLongNames = (stub) => {
  stub.state.products.push(
    makeProduct({ n: 91, categoryId: ID.catBurgers, name: LONG_LATIN, description: LONG_LATIN, price: '1250.50', status: 'INACTIVE', featured: true, order: 10 }),
    makeProduct({ n: 92, categoryId: ID.catBurgers, name: LONG_ARABIC, description: LONG_ARABIC, price: '99.00', order: 11 }),
    makeProduct({ n: 93, categoryId: ID.catBurgers, name: LONG_TOKEN, price: '10.00', availability: 'SOLD_OUT', order: 12 }),
  );
};
const LONG_NAMES = [LONG_LATIN, LONG_ARABIC, LONG_TOKEN];

const VIEWPORTS = [
  ['320', { width: 320, height: 640 }],
  ['390', { width: 390, height: 844 }],
  ['768', { width: 768, height: 1024 }],
  ['1365', { width: 1365, height: 900 }],
];
const LOCALES = [['en', 'ltr'], ['ar', 'rtl']];

const box = async (locator) => {
  await locator.scrollIntoViewIfNeeded();
  const result = await locator.boundingBox();
  expect(result, 'element has a box').not.toBeNull();
  return result;
};
const expectTouchTarget = async (locator, what) => {
  const { width, height } = await box(locator);
  expect(height, `${what} is at least 44px tall`).toBeGreaterThanOrEqual(43.5);
  expect(width, `${what} is at least 44px wide`).toBeGreaterThanOrEqual(43.5);
};

for (const [vpName, viewport] of VIEWPORTS) {
  for (const [locale, dir] of LOCALES) {
    test.describe(`list layout, ${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px`, () => {
      test.use({ viewport });

      test('long names wrap to at most two lines inside the row, with state badges and no page overflow', async ({ page, context }) => {
        await h.openMenu(page, context, { locale, before: withLongNames });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect.poll(() => h.rowNames(page)).toEqual(expect.arrayContaining(LONG_NAMES));
        expect(await h.noOverflow(page)).toBe(true);

        for (const name of LONG_NAMES) {
          const row = h.row(page, name).first();
          const rowBox = await box(row);
          expect(rowBox.x).toBeGreaterThanOrEqual(-1);
          expect(rowBox.x + rowBox.width).toBeLessThanOrEqual(viewport.width + 1);
          const title = row.locator('p[dir="auto"]').first();
          const metrics = await title.evaluate((el) => {
            const style = getComputedStyle(el);
            return { lines: el.getBoundingClientRect().height / parseFloat(style.lineHeight), overflowX: el.scrollWidth - el.clientWidth };
          });
          expect(metrics.lines, `${name.slice(0, 20)}… takes at most two lines`).toBeLessThanOrEqual(2.05);
          expect(metrics.overflowX, 'the name never spills sideways').toBeLessThanOrEqual(1);
          // The state stays visible however long the name is.
          await expect(h.availabilitySwitch(page, name, locale)).toBeVisible();
          await expect(h.editLink(page, name, locale)).toBeVisible();
        }
        const latin = h.row(page, LONG_LATIN).first();
        await expect(latin).toContainText(msg(locale, 'menu.products.state.hidden'));
        await expect(latin).toContainText(msg(locale, 'menu.badge.featured'));
        await expect(h.row(page, LONG_TOKEN).first()).toContainText(msg(locale, 'menu.products.state.soldOut'));
        await h.shot(page, `list-states-${locale}-${vpName}`, { fullPage: true });
      });

      test('a read-only member keeps the same layout: static status, note, no overflow', async ({ page, context }) => {
        await h.openMenu(page, context, { locale, permissions: VIEW_ONLY, before: withLongNames });
        await expect.poll(() => h.rowNames(page)).toEqual(expect.arrayContaining(LONG_NAMES));
        await expect(readOnlyNote(page, locale)).toBeVisible();
        await expect(rowSwitches(page)).toHaveCount(0);
        await expect(h.row(page, LONG_TOKEN).first()).toContainText(msg(locale, 'menu.products.state.soldOut'));
        expect(await h.noOverflow(page)).toBe(true);
        await h.shot(page, `list-readonly-${locale}-${vpName}`, { fullPage: true });
      });

      if (viewport.width < 1024) {
        test('every list control is a practical 44px touch target', async ({ page, context }) => {
          await h.openMenu(page, context, { locale, before: withLongNames });
          await expectTouchTarget(h.searchBox(page, locale), 'the search field');
          await expectTouchTarget(h.statusFilter(page, locale), 'the status filter');
          await expectTouchTarget(h.availabilityFilter(page, locale), 'the availability filter');
          await expectTouchTarget(h.availabilitySwitch(page, 'Classic Burger', locale), 'the availability switch');
          await expectTouchTarget(h.editLink(page, 'Classic Burger', locale), 'the edit link');
          await expectTouchTarget(addProduct(page, locale).first(), 'Add Product');

          // In a category (reorder arrows exist) and in the no-match state (Clear filters exists).
          await h.categoryButton(page, 'Burgers').click();
          await expect.poll(() => h.rowNames(page)).toEqual(expect.arrayContaining(LONG_NAMES));
          await expectTouchTarget(page.getByRole('button', { name: msg(locale, 'menu.reorder.down', { name: 'Classic Burger' }) }), 'the move-down arrow');
          await expectTouchTarget(page.getByRole('button', { name: msg(locale, 'menu.reorder.up', { name: 'Spicy Chicken Burger' }) }), 'the move-up arrow');
          await h.searchBox(page, locale).fill('zzzz-no-such');
          await expectTouchTarget(clearFilters(page, locale), 'Clear filters');
          expect(await h.noOverflow(page)).toBe(true);
        });
      }
    });
  }
}
